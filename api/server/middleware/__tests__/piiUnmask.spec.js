'use strict';

const piiUnmask = require('../piiUnmask');
const { attachUnmaskInterceptor } = require('../piiUnmask');

// Mock masking service
let mockUnmaskText = jest.fn((text) => Promise.resolve(text));
jest.mock('~/server/services/Masking/masking.service', () => ({
  unmaskText: (text, conversationId) => mockUnmaskText(text, conversationId),
}));

// Mock @librechat/data-schemas to avoid import failure
jest.mock('@librechat/data-schemas', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

describe('piiUnmask middleware and interceptor', () => {
  beforeEach(() => {
    mockUnmaskText.mockClear();
    process.env.MASKING_ENABLED = 'true';
  });

  describe('piiUnmask middleware routing', () => {
    it('resolves conversationId from req.masking', () => {
      const req = { masking: { conversationId: 'convo-1' } };
      const res = { write: jest.fn(), end: jest.fn() };
      const next = jest.fn();

      piiUnmask(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.write).not.toBe(req.write); // should be monkey-patched
    });

    it('resolves conversationId from req.params.streamId', () => {
      const req = { params: { streamId: 'stream-123' } };
      const res = { write: jest.fn(), end: jest.fn() };
      const next = jest.fn();

      piiUnmask(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.write).not.toBe(req.write); // should be monkey-patched
    });

    it('does not monkey-patch when MASKING_ENABLED=false', () => {
      process.env.MASKING_ENABLED = 'false';
      const req = { masking: { conversationId: 'convo-1' } };
      const originalWrite = jest.fn();
      const res = { write: originalWrite, end: jest.fn() };
      const next = jest.fn();

      piiUnmask(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.write).toBe(originalWrite); // unchanged
    });
  });

  describe('attachUnmaskInterceptor SSE write/end monkeypatching', () => {
    it('serializes writes and ends in order', async () => {
      const originalWrite = jest.fn((chunk, enc, cb) => cb && cb());
      const originalEnd = jest.fn((chunk, enc, cb) => cb && cb());

      const res = {
        write: originalWrite,
        end: originalEnd,
      };

      const conversationId = 'convo-1';
      attachUnmaskInterceptor(res, conversationId);

      // Setup mock unmask rules
      mockUnmaskText.mockImplementation(async (text) => {
        // Add artificial delay to check queueing
        await new Promise((resolve) => setTimeout(resolve, 50));
        return text.replace('[EMAIL_1]', 'alice@example.com');
      });

      res.write('This is chunk 1 [EMAIL_1]');
      res.end('End [EMAIL_1]');

      // Wait for execution queue to process
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(originalWrite).toHaveBeenCalledWith('This is chunk 1 alice@example.com', undefined, expect.any(Function));
      expect(originalEnd).toHaveBeenCalledWith('End alice@example.com', undefined, expect.any(Function));
    });

    it('buffers trailing partial tokens across chunks', async () => {
      const originalWrite = jest.fn((chunk, enc, cb) => cb && cb());
      const originalEnd = jest.fn((chunk, enc, cb) => cb && cb());

      const res = {
        write: originalWrite,
        end: originalEnd,
      };

      const conversationId = 'convo-1';
      attachUnmaskInterceptor(res, conversationId);

      mockUnmaskText.mockImplementation((text) => {
        return Promise.resolve(text.replace('[EMAIL_1]', 'alice@example.com'));
      });

      // Split "[EMAIL_1]" as: "chunk 1 [EM" and "AIL_1] chunk 2"
      res.write('chunk 1 [EM');
      res.write('AIL_1] chunk 2');
      res.end('done');

      // Wait for queue
      await new Promise((resolve) => setTimeout(resolve, 50));

      // First write should have been buffered, writing "chunk 1 "
      expect(originalWrite).toHaveBeenNthCalledWith(1, 'chunk 1 ', undefined, expect.any(Function));
      // Second write should be combined and unmasked: "alice@example.com chunk 2"
      expect(originalWrite).toHaveBeenNthCalledWith(2, 'alice@example.com chunk 2', undefined, expect.any(Function));
    });
  });
});
