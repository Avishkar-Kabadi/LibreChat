'use strict';

/**
 * @file detector.service.test.js
 * @description Unit tests for the PII detection engine.
 */

// Stub out the logger so tests don't produce noise
jest.mock('@librechat/data-schemas', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const { detect, findBlockingMatch, luhn } = require('../detector.service');

// ---------------------------------------------------------------------------
// Luhn algorithm
// ---------------------------------------------------------------------------
describe('luhn()', () => {
  test('valid Visa card number passes', () => {
    expect(luhn('4532015112830366')).toBe(true);
  });
  test('invalid number fails', () => {
    expect(luhn('1234567890123456')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// EMAIL detection
// ---------------------------------------------------------------------------
describe('detect() — EMAIL', () => {
  test('detects plain email address', () => {
    const matches = detect('Contact me at alice@example.com for details.');
    const email = matches.find((m) => m.type === 'EMAIL');
    expect(email).toBeDefined();
    expect(email.value).toBe('alice@example.com');
    expect(email.action).toBe('mask');
  });

  test('detects multiple emails', () => {
    const matches = detect('Send to a@b.com and c@d.org');
    const emails = matches.filter((m) => m.type === 'EMAIL');
    expect(emails).toHaveLength(2);
  });

  test('does not detect invalid email', () => {
    const matches = detect('not-an-email');
    expect(matches.filter((m) => m.type === 'EMAIL')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// CREDIT_CARD detection + Luhn validation
// ---------------------------------------------------------------------------
describe('detect() — CREDIT_CARD', () => {
  test('detects valid Visa number', () => {
    const matches = detect('My card: 4532015112830366');
    const cc = matches.find((m) => m.type === 'CREDIT_CARD');
    expect(cc).toBeDefined();
    expect(cc.action).toBe('mask');
  });

  test('does not detect Luhn-invalid card number', () => {
    const matches = detect('4532015112830000');
    expect(matches.filter((m) => m.type === 'CREDIT_CARD')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// JWT/TOKEN detection
// ---------------------------------------------------------------------------
describe('detect() — TOKEN', () => {
  test('detects JWT token', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
      'eyJzdWIiOiIxMjM0NTY3ODkwIn0.' +
      'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const matches = detect(`Token: ${jwt}`);
    const token = matches.find((m) => m.type === 'TOKEN');
    expect(token).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// BLOCKING rules — AWS key
// ---------------------------------------------------------------------------
describe('findBlockingMatch()', () => {
  test('blocks AWS Access Key ID', () => {
    const text = 'export AWS_ACCESS_KEY_ID is AKIAIOSFODNN7EXAMPLE';
    const blocked = findBlockingMatch(text);
    expect(blocked).toBeDefined();
    expect(blocked.action).toBe('block');
    expect(blocked.type).toBe('AWS_KEY');
  });

  test('blocks PEM private key', () => {
    const text = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----';
    const blocked = findBlockingMatch(text);
    expect(blocked).toBeDefined();
    expect(blocked.type).toBe('PRIVATE_KEY');
  });

  test('returns null for clean text', () => {
    const blocked = findBlockingMatch('Hello, world! How are you today?');
    expect(blocked).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// URL detection
// ---------------------------------------------------------------------------
describe('detect() — URL', () => {
  test('detects https URL', () => {
    const matches = detect('Visit https://example.com/path?q=1 for more info.');
    const url = matches.find((m) => m.type === 'URL');
    expect(url).toBeDefined();
    expect(url.value).toContain('https://example.com');
  });
});

// ---------------------------------------------------------------------------
// Overlap deduplication
// ---------------------------------------------------------------------------
describe('deduplication', () => {
  test('does not return overlapping matches', () => {
    // A URL contains an email-like pattern — overlap should be resolved
    const text = 'mailto:test@example.com is not an https URL';
    const matches = detect(text);
    let lastEnd = -1;
    for (const m of matches) {
      expect(m.start).toBeGreaterThanOrEqual(lastEnd);
      lastEnd = m.end;
    }
  });
});
