'use strict';

/**
 * @file tokenVault.service.test.js
 * @description Unit tests for the token vault (encryption + Redis logic).
 */

jest.mock('@librechat/data-schemas', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

// Provide a valid 32-byte hex key for test environment
process.env.MASKING_VAULT_ENCRYPTION_KEY =
  'a'.repeat(64); // 64 hex chars = 32 bytes

// Mock the Redis-backed cache so tests run without a Redis instance
jest.mock('~/cache/getLogStores', () => () => null);

const { addEntry, getOriginal, getAllOriginals, deleteVault } = require('../tokenVault.service');
const { encrypt, decrypt } = require('../crypto.service');

// ---------------------------------------------------------------------------
// crypto.service
// ---------------------------------------------------------------------------
describe('crypto.service — encrypt/decrypt round-trip', () => {
  test('encrypts and decrypts a string correctly', () => {
    const original = 'alice@example.com';
    const enc = encrypt(original);
    expect(enc).not.toBe(original);
    expect(decrypt(enc)).toBe(original);
  });

  test('each encryption produces a unique ciphertext (random IV)', () => {
    const enc1 = encrypt('secret');
    const enc2 = encrypt('secret');
    expect(enc1).not.toBe(enc2);
  });

  test('throws on malformed ciphertext', () => {
    expect(() => decrypt('bad:data')).toThrow();
  });
});

// ---------------------------------------------------------------------------
// tokenVault.service (using in-memory fallback since Redis is mocked to null)
// ---------------------------------------------------------------------------
describe('tokenVault.service', () => {
  const convId = 'test-conv-001';

  afterEach(async () => {
    await deleteVault(convId);
  });

  test('addEntry and getOriginal round-trip', async () => {
    await addEntry(convId, '[EMAIL_1]', 'alice@example.com');
    const original = await getOriginal(convId, '[EMAIL_1]');
    expect(original).toBe('alice@example.com');
  });

  test('getOriginal returns null for unknown token', async () => {
    const result = await getOriginal(convId, '[UNKNOWN_99]');
    expect(result).toBeNull();
  });

  test('getAllOriginals returns all entries decrypted', async () => {
    await addEntry(convId, '[EMAIL_1]', 'alice@example.com');
    await addEntry(convId, '[PHONE_1]', '+1-555-555-5555');
    const all = await getAllOriginals(convId);
    expect(all['[EMAIL_1]']).toBe('alice@example.com');
    expect(all['[PHONE_1]']).toBe('+1-555-555-5555');
  });

  test('deleteVault clears all entries', async () => {
    await addEntry(convId, '[EMAIL_1]', 'alice@example.com');
    await deleteVault(convId);
    const result = await getOriginal(convId, '[EMAIL_1]');
    expect(result).toBeNull();
  });

  test('stores different values for same type in same conversation', async () => {
    await addEntry(convId, '[EMAIL_1]', 'alice@example.com');
    await addEntry(convId, '[EMAIL_2]', 'bob@example.com');
    const all = await getAllOriginals(convId);
    expect(Object.keys(all)).toHaveLength(2);
    expect(all['[EMAIL_1]']).toBe('alice@example.com');
    expect(all['[EMAIL_2]']).toBe('bob@example.com');
  });
});
