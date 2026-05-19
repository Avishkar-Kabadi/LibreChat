'use strict';

/**
 * @file tokenVault.service.js
 * @description Manages the PII token vault stored in Redis with AES-256-GCM encryption.
 *
 * Vault entry format in Redis:
 *   Key  : vault:{conversationId}
 *   Value: JSON object mapping token → encrypted(originalValue)
 *   TTL  : MASKING_VAULT_TTL_SECONDS (default 3600)
 *
 * If Redis is unavailable the vault gracefully degrades using an in-process
 * Map, and logs a CRITICAL alert.
 *
 * @module services/Masking/tokenVault.service
 */

const { logger } = require('@librechat/data-schemas');
const { encrypt, decrypt } = require('./crypto.service');

/** @constant {number} Default TTL in seconds (1 hour) */
const DEFAULT_TTL = 3600;

/** @constant {string} Redis key prefix for vault entries */
const VAULT_KEY_PREFIX = 'vault:';

/** In-memory fallback used when Redis is unavailable */
const inMemoryFallback = new Map();

/**
 * Resolves TTL from environment, with a sane default.
 *
 * @returns {number} TTL in seconds
 */
function getVaultTtl() {
  const ttl = parseInt(process.env.MASKING_VAULT_TTL_SECONDS ?? String(DEFAULT_TTL), 10);
  return Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_TTL;
}

/**
 * Gets the Redis client from LibreChat's existing cache infrastructure.
 * Returns null if Redis is not configured / connected.
 *
 * @returns {import('ioredis').Redis|null}
 */
function getRedisClient() {
  try {
    // LibreChat uses getLogStores for its internal cache; we tap into its
    // underlying ioredis client when USE_REDIS is enabled.
    const getLogStores = require('~/cache/getLogStores');
    const store = getLogStores('masking_vault');
    // ioredis client is exposed as store.client on KeyvRedis
    return store?.client ?? null;
  } catch {
    return null;
  }
}

/**
 * @typedef {Object<string, string>} TokenMap
 * Maps token strings (e.g. "[EMAIL_1]") to encrypted original values.
 */

/**
 * Loads the token map for a conversation from Redis (or fallback).
 *
 * @param {string} conversationId
 * @returns {Promise<TokenMap>}
 */
async function loadVault(conversationId) {
  const redisKey = `${VAULT_KEY_PREFIX}${conversationId}`;
  const redis = getRedisClient();

  if (redis) {
    try {
      const raw = await redis.get(redisKey);
      return raw ? JSON.parse(raw) : {};
    } catch (err) {
      logger.error('[tokenVault] Redis GET failed — using in-memory fallback', {
        error: err.message,
        conversationId,
      });
    }
  } else {
    logger.warn('[tokenVault] Redis unavailable — using in-memory fallback');
  }

  return inMemoryFallback.get(redisKey) ?? {};
}

/**
 * Persists the token map back to Redis (or in-memory fallback).
 *
 * @param {string} conversationId
 * @param {TokenMap} vault
 * @returns {Promise<void>}
 */
async function saveVault(conversationId, vault) {
  const redisKey = `${VAULT_KEY_PREFIX}${conversationId}`;
  const ttl = getVaultTtl();
  const redis = getRedisClient();

  if (redis) {
    try {
      await redis.set(redisKey, JSON.stringify(vault), 'EX', ttl);
      return;
    } catch (err) {
      logger.error('[tokenVault] Redis SET failed — falling back to in-memory', {
        error: err.message,
        conversationId,
      });
    }
  }

  // In-memory fallback (no TTL enforcement here — ephemeral)
  inMemoryFallback.set(redisKey, vault);
}

/**
 * Adds a new PII entry to the vault.
 * The original value is encrypted before storage.
 *
 * @param {string} conversationId
 * @param {string} token   - e.g. "[EMAIL_1]"
 * @param {string} original - The raw PII value to vault
 * @returns {Promise<void>}
 */
async function addEntry(conversationId, token, original) {
  const vault = await loadVault(conversationId);
  vault[token] = encrypt(original);
  await saveVault(conversationId, vault);
}

/**
 * Retrieves the original PII value for a given token.
 *
 * @param {string} conversationId
 * @param {string} token - e.g. "[EMAIL_1]"
 * @returns {Promise<string|null>} Decrypted original, or null if not found
 */
async function getOriginal(conversationId, token) {
  const vault = await loadVault(conversationId);
  const encryptedValue = vault[token];
  if (!encryptedValue) {
    return null;
  }
  try {
    return decrypt(encryptedValue);
  } catch (err) {
    logger.error('[tokenVault] Failed to decrypt vault entry', {
      token,
      conversationId,
      error: err.message,
    });
    return null;
  }
}

/**
 * Returns the full token→original map for a conversation (decrypted).
 * Used for bulk unmasking LLM responses.
 *
 * @param {string} conversationId
 * @returns {Promise<Object<string, string>>} token → plaintext PII
 */
async function getAllOriginals(conversationId) {
  const vault = await loadVault(conversationId);
  /** @type {Object<string, string>} */
  const result = {};
  for (const [token, encryptedValue] of Object.entries(vault)) {
    try {
      result[token] = decrypt(encryptedValue);
    } catch {
      logger.warn('[tokenVault] Could not decrypt entry — skipping', { token, conversationId });
    }
  }
  return result;
}

/**
 * Deletes the vault for a conversation (e.g. on conversation deletion).
 *
 * @param {string} conversationId
 * @returns {Promise<void>}
 */
async function deleteVault(conversationId) {
  const redisKey = `${VAULT_KEY_PREFIX}${conversationId}`;
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(redisKey);
    } catch (err) {
      logger.error('[tokenVault] Redis DEL failed', { error: err.message, conversationId });
    }
  }
  inMemoryFallback.delete(redisKey);
}

module.exports = { addEntry, getOriginal, getAllOriginals, deleteVault, loadVault };
