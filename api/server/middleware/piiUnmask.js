'use strict';

/**
 * @file piiUnmask.js
 * @description SSE/streaming response interceptor that replaces masked tokens
 * in LLM responses with the original PII values before sending to the client.
 *
 * Usage: wrap the SSE write function in the streaming handler, or attach as
 * an Express `res.write` monkey-patch for SSE routes.
 *
 * @module server/middleware/piiUnmask
 */

const { logger } = require('@librechat/data-schemas');
const { unmaskText } = require('~/server/services/Masking/masking.service');

/**
 * Creates an unmasking wrapper around an SSE response object.
 *
 * This monkey-patches `res.write` so that every SSE chunk is inspected
 * for masked tokens and replaced with originals before transmission.
 *
 * @param {import('express').Response} res
 * @param {string} conversationId
 * @returns {void}
 */
function attachUnmaskInterceptor(res, conversationId) {
  if (!conversationId || process.env.MASKING_ENABLED === 'false') {
    return;
  }

  const originalWrite = res.write.bind(res);

  /**
   * @param {string|Buffer} chunk
   * @param {BufferEncoding} [encoding]
   * @param {Function} [callback]
   */
  res.write = async function piiUnmaskWrite(chunk, encoding, callback) {
    // Handle both Buffer and string chunks
    let chunkStr;
    try {
      chunkStr = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
    } catch {
      return originalWrite(chunk, encoding, callback);
    }

    // Only process SSE data lines
    if (typeof chunkStr !== 'string' || !chunkStr.includes('[')) {
      return originalWrite(chunk, encoding, callback);
    }

    try {
      const unmasked = await unmaskText(chunkStr, conversationId);
      if (unmasked !== chunkStr) {
        console.log(`\n[TESTING - piiUnmask] Replaced masked token in SSE chunk.`);
        console.log(`  -> Original chunk: "${chunkStr.replace(/\n/g, '\\n')}"`);
        console.log(`  -> Unmasked chunk: "${unmasked.replace(/\n/g, '\\n')}"\n`);
      }
      return originalWrite(
        Buffer.isBuffer(chunk) ? Buffer.from(unmasked, 'utf8') : unmasked,
        encoding,
        callback,
      );
    } catch (err) {
      logger.error('[piiUnmask] Failed to unmask SSE chunk — sending as-is', {
        error: err.message,
        conversationId,
      });
      return originalWrite(chunk, encoding, callback);
    }
  };
}

/**
 * Express middleware that attaches the SSE unmask interceptor to `res`.
 * Reads `req.masking.conversationId` set by the piiMask middleware.
 *
 * @type {import('express').RequestHandler}
 */
function piiUnmask(req, res, next) {
  const conversationId =
    req.masking?.conversationId ??
    req.body?.conversationId ??
    req.query?.conversationId;

  if (conversationId) {
    attachUnmaskInterceptor(res, conversationId);
  }

  return next();
}

module.exports = piiUnmask;
module.exports.attachUnmaskInterceptor = attachUnmaskInterceptor;
