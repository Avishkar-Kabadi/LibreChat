'use strict';

/**
 * @file detector.service.js
 * @description PII & secret detection engine.
 *
 * Runs a prioritised set of rules against an input string and returns:
 *  - A list of {action: 'mask'|'block', type, value, start, end} matches
 *  - Ready to feed into the tokenizer or the request-blocker
 *
 * Detection uses: validator, libphonenumber-js, and regex patterns.
 *
 * @module services/Masking/detector.service
 */

const { logger } = require('@librechat/data-schemas');

/** @type {import('./masking.rules.json')} */
const defaultRules = require('./masking.rules.json');

// ---------------------------------------------------------------------------
// Regex patterns
// ---------------------------------------------------------------------------

const PATTERNS = {
  /** RFC-5321 email */
  EMAIL: /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g,

  /** US Social Security Number (SSN) */
  ID_NUMBER: /\b(?!000|666|9\d\d)\d{3}[-\s](?!00)\d{2}[-\s](?!0000)\d{4}\b/g,

  /** Visa / MC / Amex / Discover — 13-19 digits */
  CREDIT_CARD: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|6(?:011|5[0-9]{2})[0-9]{12}|(?:2131|1800|35\d{3})\d{11})\b/g,

  /** IBAN — 2-letter country + 2 check digits + up to 30 alphanumeric */
  IBAN: /\b[A-Z]{2}\d{2}[A-Z0-9]{4,30}\b/g,

  /** http(s) URLs */
  URL: /https?:\/\/[^\s"'<>]+/g,

  /** Generic high-entropy API keys (≥20 chars of base62 + specials) */
  API_KEY:
    /\b(?:sk[-_][a-zA-Z0-9]{20,}|pk[-_][a-zA-Z0-9]{20,}|[a-zA-Z0-9]{32,}(?<![a-z]{32,}|[A-Z]{32,}|[0-9]{32,}))\b/g,

  /** JWT — three dot-separated base64url segments */
  TOKEN: /\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\b/g,

  /** AWS Access Key ID */
  AWS_KEY: /\b(?:AKIA|AGPA|AIPA|ANPA|ANVA|AROA|ASCA|ASIA)[0-9A-Z]{16}\b/g,

  /** AWS Secret Access Key — 40 chars base62 */
  AWS_SECRET: /\b[A-Za-z0-9/+]{40}\b/g,

  /** PEM private key block */
  PRIVATE_KEY: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,

  /** .env-style secrets: KEY=VALUE where value is not a placeholder */
  ENV_SECRET:
    /\b([A-Z][A-Z0-9_]{3,})=(?!(?:true|false|null|undefined|''|""))[^\s#]{4,}/g,

  /** GitHub PAT */
  GITHUB_TOKEN: /\b(?:ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{36}\b|\bgithub_pat_[a-zA-Z0-9_]{82}\b/g,

  /** Stripe API Key */
  STRIPE_KEY: /\b(?:sk|pk)_(?:live|test)_[0-9a-zA-Z]{24,}\b/g,

  /** Google Cloud / Maps API Key */
  GOOGLE_API_KEY: /\bAIzaSy[a-zA-Z0-9_\-]{33}\b/g,

  /** Slack OAuth Token or Webhook URL */
  SLACK_TOKEN: /\bxox[baprs]-[0-9]{10,13}-[a-zA-Z0-9]{24,}\b|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8}\/B[A-Z0-9]{8}\/[A-Za-z0-9]{24}/g,

  /** OpenAI API Key */
  OPENAI_API_KEY: /\bsk-proj-[a-zA-Z0-9-_]{32,}\b|\bsk-[a-zA-Z0-9]{48}\b/g,

  /** Basic Name pattern (Title Case First Last) */
  NAME: /\b[A-Z][a-z]{1,15}\s[A-Z][a-z]{1,15}\b/g,
};

// ---------------------------------------------------------------------------
// Luhn check for credit cards
// ---------------------------------------------------------------------------

/**
 * Validates a credit card number using the Luhn algorithm.
 *
 * @param {string} num - Digit string (spaces/dashes stripped)
 * @returns {boolean}
 */
function luhn(num) {
  let sum = 0;
  let alt = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let n = parseInt(num[i], 10);
    if (alt) {
      n *= 2;
      if (n > 9) {
        n -= 9;
      }
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

// ---------------------------------------------------------------------------
// Phone detection via libphonenumber-js (optional dependency)
// ---------------------------------------------------------------------------

let parsePhoneNumberFromString;
try {
  ({ parsePhoneNumberFromString } = require('libphonenumber-js'));
} catch {
  logger.warn(
    '[detector.service] libphonenumber-js not installed — phone detection disabled. ' +
      'Install with: npm install libphonenumber-js',
  );
}

/** Simple regex to find potential phone number regions to test with libphonenumber-js */
const PHONE_CANDIDATE_RE = /(?:\+?[\d\s\-().]{7,20})/g;

/**
 * Extracts phone number matches from text using libphonenumber-js.
 *
 * @param {string} text
 * @returns {Array<{value: string, start: number, end: number}>}
 */
function detectPhones(text) {
  if (!parsePhoneNumberFromString) {
    return [];
  }
  const results = [];
  let m;
  PHONE_CANDIDATE_RE.lastIndex = 0;
  while ((m = PHONE_CANDIDATE_RE.exec(text)) !== null) {
    const candidate = m[0].trim();
    try {
      let parsed = parsePhoneNumberFromString(candidate, 'IN');
      if (!parsed || !parsed.isValid()) {
        parsed = parsePhoneNumberFromString(candidate, 'US');
      }
      if (!parsed || !parsed.isValid()) {
        parsed = parsePhoneNumberFromString(candidate);
      }

      if (parsed && parsed.isValid()) {
        results.push({ value: candidate, start: m.index, end: m.index + m[0].length });
      } else if (/^\d{10}$/.test(candidate.replace(/[\s\-().]/g, ''))) {
        // Fallback: 10 digit number
        results.push({ value: candidate, start: m.index, end: m.index + m[0].length });
      }
    } catch {
      // not a phone
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// Core detector
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} DetectionMatch
 * @property {'mask'|'block'} action
 * @property {string} type  - rule ID (e.g. 'EMAIL', 'AWS_KEY')
 * @property {string} value - matched text
 * @property {number} start
 * @property {number} end
 */

/**
 * Runs all active rules against `text` and returns sorted, deduplicated matches.
 *
 * @param {string} text - Input text to scan
 * @param {object[]} [ruleOverrides] - Optional rule list (defaults to masking.rules.json)
 * @returns {DetectionMatch[]}
 */
function detect(text, ruleOverrides) {
  const rules = (ruleOverrides ?? defaultRules.rules).filter((r) => r.enabled);
  /** @type {DetectionMatch[]} */
  const matches = [];

  for (const rule of rules) {
    const { id, action } = rule;
    const pattern = PATTERNS[id];

    if (id === 'PHONE') {
      const phones = detectPhones(text);
      for (const p of phones) {
        matches.push({ action: 'mask', type: 'PHONE', ...p });
      }
      continue;
    }

    if (!pattern) {
      logger.warn(`[detector.service] No pattern defined for rule '${id}' — skipping`);
      continue;
    }

    // Reset regex state
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(text)) !== null) {
      const value = m[0];
      const start = m.index;
      const end = start + value.length;

      // Extra validation for credit cards
      if (id === 'CREDIT_CARD' && !luhn(value.replace(/[\s\-]/g, ''))) {
        continue;
      }

      matches.push({ action: action ?? 'mask', type: id, value, start, end });
    }
  }

  // Sort by start index, prioritise block actions, then prioritize longer matches on overlap
  matches.sort(
    (a, b) =>
      a.start - b.start ||
      (a.action === 'block' && b.action !== 'block' ? -1 : b.action === 'block' && a.action !== 'block' ? 1 : 0) ||
      (b.end - b.start) - (a.end - a.start)
  );

  return deduplicateOverlaps(matches);
}

/**
 * Removes overlapping matches, preferring higher-priority (block) entries.
 *
 * @param {DetectionMatch[]} matches - Sorted list
 * @returns {DetectionMatch[]}
 */
function deduplicateOverlaps(matches) {
  const result = [];
  let lastEnd = -1;
  for (const m of matches) {
    if (m.start >= lastEnd) {
      result.push(m);
      lastEnd = m.end;
    }
  }
  return result;
}

/**
 * Quick check — does the text contain any block-action matches?
 *
 * @param {string} text
 * @param {object[]} [ruleOverrides]
 * @returns {DetectionMatch|null} First blocking match, or null
 */
function findBlockingMatch(text, ruleOverrides) {
  const matches = detect(text, ruleOverrides);
  return matches.find((m) => m.action === 'block') ?? null;
}

module.exports = { detect, findBlockingMatch, luhn };
