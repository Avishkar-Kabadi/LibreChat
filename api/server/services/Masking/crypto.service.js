'use strict';

/**
 * @file crypto.service.js
 * @description AES-256-GCM encryption/decryption service for PII vault entries.
 *
 * Vault entries are stored as: base64(iv):base64(authTag):base64(ciphertext)
 * The encryption key is derived from MASKING_VAULT_ENCRYPTION_KEY (32-byte hex).
 *
 * @module services/Masking/crypto.service
 */

const crypto = require('node:crypto');
const { logger } = require('@librechat/data-schemas');

/** @constant {string} Algorithm used for symmetric encryption */
const ALGORITHM = 'aes-256-gcm';

/** @constant {number} IV length in bytes for GCM mode */
const IV_LENGTH = 12;

/** @constant {number} GCM auth tag length in bytes */
const AUTH_TAG_LENGTH = 16;

/**
 * Resolves and validates the 32-byte encryption key from environment.
 * Throws on startup if the key is missing or has the wrong length.
 *
 * @returns {Buffer} 32-byte key buffer
 * @throws {Error} When MASKING_VAULT_ENCRYPTION_KEY is missing or invalid
 */
function getEncryptionKey() {
  const hexKey = process.env.MASKING_VAULT_ENCRYPTION_KEY;
  if (!hexKey) {
    throw new Error(
      '[crypto.service] MASKING_VAULT_ENCRYPTION_KEY is not set. ' +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }
  const keyBuf = Buffer.from(hexKey, 'hex');
  if (keyBuf.length !== 32) {
    throw new Error(
      `[crypto.service] MASKING_VAULT_ENCRYPTION_KEY must be a 64-char hex string (32 bytes). ` +
        `Got ${keyBuf.length} bytes.`,
    );
  }
  return keyBuf;
}

/**
 * Encrypts a plaintext string using AES-256-GCM.
 *
 * @param {string} plaintext - The value to encrypt (e.g. raw PII)
 * @returns {string} Encoded as "base64iv:base64tag:base64ciphertext"
 * @throws {Error} On encryption failure
 */
function encrypt(plaintext) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [iv.toString('base64'), authTag.toString('base64'), encrypted.toString('base64')].join(
    ':',
  );
}

/**
 * Decrypts an AES-256-GCM encrypted string produced by {@link encrypt}.
 *
 * @param {string} encryptedStr - "base64iv:base64tag:base64ciphertext"
 * @returns {string} The original plaintext
 * @throws {Error} On decryption failure or authentication tag mismatch
 */
function decrypt(encryptedStr) {
  const key = getEncryptionKey();
  const parts = encryptedStr.split(':');
  if (parts.length !== 3) {
    throw new Error('[crypto.service] Invalid encrypted string format — expected iv:tag:cipher');
  }

  const [ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);

  try {
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (err) {
    logger.error('[crypto.service] Decryption failed — possible key mismatch or data corruption:', {
      error: err.message,
    });
    throw new Error('[crypto.service] Decryption failed');
  }
}

/**
 * Safely tests whether encrypt/decrypt round-trips correctly.
 * Useful as a startup health check.
 *
 * @returns {boolean} true if round-trip succeeds
 */
function selfTest() {
  try {
    const sample = 'test-pii-value-123@example.com';
    const enc = encrypt(sample);
    const dec = decrypt(enc);
    return dec === sample;
  } catch {
    return false;
  }
}

module.exports = { encrypt, decrypt, selfTest };
