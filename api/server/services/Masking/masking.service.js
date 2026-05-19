'use strict';

/**
 * @file masking.service.js
 * @description Orchestrates PII masking/unmasking and audit logging.
 *
 * Public API:
 *   maskText(text, conversationId)       → { maskedText, hadBlocking }
 *   unmaskText(text, conversationId)     → unmaskedText
 *   auditLog(payload)                    → void
 *
 * @module services/Masking/masking.service
 */

const pino = require('pino');
const { logger } = require('@librechat/data-schemas');
const { detect } = require('./detector.service');
const { addEntry, getAllOriginals } = require('./tokenVault.service');

// ---------------------------------------------------------------------------
// Pino audit logger — redacts anything that could carry raw PII
// ---------------------------------------------------------------------------

/** @type {import('pino').Logger} */
const auditLogger = pino(
  {
    name: 'pii-audit',
    level: process.env.MASKING_AUDIT_LOG_LEVEL ?? 'info',
    redact: {
      paths: [
        'originalRequest',
        'rawMessage',
        'req.body',
        'res.body',
        '*.password',
        '*.token',
        '*.secret',
      ],
      censor: '[REDACTED]',
    },
  },
  pino.destination(process.env.MASKING_AUDIT_LOG_FILE ?? process.stdout.fd),
);

// ---------------------------------------------------------------------------
// Counter maps for deterministic token numbering per conversation
// ---------------------------------------------------------------------------

/** @type {Map<string, Map<string, number>>} conversationId → typeCounters */
const counterStore = new Map();

/**
 * Returns (and increments) the next counter for a given type within a conversation.
 *
 * @param {string} conversationId
 * @param {string} type - PII type, e.g. 'EMAIL'
 * @returns {number}
 */
function nextCounter(conversationId, type) {
  if (!counterStore.has(conversationId)) {
    counterStore.set(conversationId, new Map());
  }
  const counters = counterStore.get(conversationId);
  const n = (counters.get(type) ?? 0) + 1;
  counters.set(type, n);
  return n;
}

/**
 * Formats a token string: "[EMAIL_3]"
 *
 * @param {string} type
 * @param {number} n
 * @returns {string}
 */
function formatToken(type, n) {
  return `[${type}_${n}]`;
}

// ---------------------------------------------------------------------------
// Token deduplication cache per conversation (value → existing token)
// ---------------------------------------------------------------------------

/** @type {Map<string, Map<string, string>>} conversationId → valueToToken */
const dedupeStore = new Map();

/**
 * Looks up an existing token for `value`, or creates a new one.
 *
 * @param {string} conversationId
 * @param {string} type
 * @param {string} value
 * @returns {{ token: string, isNew: boolean }}
 */
function resolveToken(conversationId, type, value) {
  if (!dedupeStore.has(conversationId)) {
    dedupeStore.set(conversationId, new Map());
  }
  const cache = dedupeStore.get(conversationId);
  const cacheKey = `${type}::${value}`;
  if (cache.has(cacheKey)) {
    return { token: cache.get(cacheKey), isNew: false };
  }
  const n = nextCounter(conversationId, type);
  const token = formatToken(type, n);
  cache.set(cacheKey, token);
  return { token, isNew: true };
}

// ---------------------------------------------------------------------------
// Masking
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} MaskResult
 * @property {string} maskedText
 * @property {boolean} hadBlocking - true if a blocking rule was triggered
 * @property {string|null} blockingType - type of blocking match, if any
 */

/**
 * Scans `text` for PII matches, replaces them with deterministic tokens, and
 * vaults the original values (encrypted) in Redis.
 *
 * @param {string} text            - Raw user/assistant message
 * @param {string} conversationId
 * @returns {Promise<MaskResult>}
 */
async function maskText(text, conversationId) {
  const enabled = process.env.MASKING_ENABLED !== 'false';
  if (!enabled) {
    return { maskedText: text, hadBlocking: false, blockingType: null };
  }

  const matches = detect(text);

  // Check for blocking matches first (high-risk secrets)
  const blocking = matches.find((m) => m.action === 'block');
  if (blocking) {
    logger.warn('[masking.service] Blocking match found', {
      type: blocking.type,
      conversationId,
    });
    return { maskedText: text, hadBlocking: true, blockingType: blocking.type };
  }

  if (matches.length === 0) {
    return { maskedText: text, hadBlocking: false, blockingType: null };
  }

  // Replace matches from right-to-left to preserve offsets
  let result = text;
  const vaultPromises = [];

  for (const match of [...matches].reverse()) {
    const { token, isNew } = resolveToken(conversationId, match.type, match.value);
    result = result.slice(0, match.start) + token + result.slice(match.end);
    if (isNew) {
      vaultPromises.push(addEntry(conversationId, token, match.value));
    }
  }

  await Promise.all(vaultPromises);

  return { maskedText: result, hadBlocking: false, blockingType: null };
}

// ---------------------------------------------------------------------------
// Unmasking
// ---------------------------------------------------------------------------

/** Matches any token of the form [TYPE_N] */
const TOKEN_RE = /\[([A-Z_]+)_(\d+)\]/g;

/**
 * Replaces masked tokens in an LLM response with the original values from the vault.
 * If a token is not found (model paraphrased it), logs a warning and leaves it in place.
 *
 * @param {string} text            - LLM response potentially containing tokens
 * @param {string} conversationId
 * @returns {Promise<string>} Unmasked text
 */
async function unmaskText(text, conversationId) {
  const enabled = process.env.MASKING_ENABLED !== 'false';
  if (!enabled || !TOKEN_RE.test(text)) {
    TOKEN_RE.lastIndex = 0;
    return text;
  }
  TOKEN_RE.lastIndex = 0;

  const originals = await getAllOriginals(conversationId);
  let unmasked = text;

  for (const [token, original] of Object.entries(originals)) {
    if (unmasked.includes(token)) {
      unmasked = unmasked.split(token).join(original);
    }
  }

  // Log any remaining unmatched tokens
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(unmasked)) !== null) {
    logger.warn('[masking.service] Unmatched token in LLM response — model may have paraphrased', {
      token: m[0],
      conversationId,
    });
  }

  return unmasked;
}

// ---------------------------------------------------------------------------
// Audit logging
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} AuditPayload
 * @property {string} userId
 * @property {string} conversationId
 * @property {string} maskedRequest  - NEVER the original request
 * @property {string} provider
 * @property {string[]} detectedTypes
 * @property {number}  matchCount
 */

/**
 * Writes an audit log entry. Raw PII is NEVER logged.
 *
 * @param {AuditPayload} payload
 * @returns {void}
 */
function auditLog(payload) {
  auditLogger.info({
    event: 'pii_mask',
    timestamp: new Date().toISOString(),
    userId: payload.userId,
    conversationId: payload.conversationId,
    maskedRequest: payload.maskedRequest,
    provider: payload.provider,
    detectedTypes: payload.detectedTypes,
    matchCount: payload.matchCount,
  });
}

/**
 * Clears the in-memory counter and dedupe caches for a conversation.
 * Call this when a conversation is deleted.
 *
 * @param {string} conversationId
 */
function clearConversationCache(conversationId) {
  counterStore.delete(conversationId);
  dedupeStore.delete(conversationId);
}

module.exports = { maskText, unmaskText, auditLog, clearConversationCache };
