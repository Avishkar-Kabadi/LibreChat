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
 * This monkey-patches `res.write` and `res.end` so that every chunk is inspected
 * for masked tokens and replaced with originals before transmission.
 * Uses a promise queue to serialize writes and end calls to prevent race conditions.
 * Buffers partial tokens to handle token splitting across chunks.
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
  const originalEnd = res.end.bind(res);

  let queue = Promise.resolve();
  let partialBuffer = '';

  const PARTIAL_TOKEN_RE = /\[[A-Z_]*(?:_\d*)?$/;

  const processChunk = async (chunk, isEnd) => {
    let chunkStr = '';
    if (chunk) {
      chunkStr = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
    }

    if (partialBuffer) {
      chunkStr = partialBuffer + chunkStr;
      partialBuffer = '';
    }

    if (!isEnd) {
      const match = chunkStr.match(PARTIAL_TOKEN_RE);
      if (match) {
        const partialIndex = match.index;
        partialBuffer = chunkStr.slice(partialIndex);
        chunkStr = chunkStr.slice(0, partialIndex);
      }
    }

    if (chunkStr.includes('[')) {
      try {
        chunkStr = await unmaskText(chunkStr, conversationId);
      } catch (err) {
        logger.error('[piiUnmask] Failed to unmask chunk', {
          error: err.message,
          conversationId,
        });
      }
    }

    return Buffer.isBuffer(chunk) ? Buffer.from(chunkStr, 'utf8') : chunkStr;
  };

  res.write = function piiUnmaskWrite(chunk, encoding, callback) {
    queue = queue.then(async () => {
      const processed = await processChunk(chunk, false);
      return new Promise((resolve) => {
        originalWrite(processed, encoding, (err) => {
          if (callback) callback(err);
          resolve();
        });
      });
    });
    return true;
  };

  res.end = function piiUnmaskEnd(chunk, encoding, callback) {
    queue = queue.then(async () => {
      const processed = await processChunk(chunk, true);
      return new Promise((resolve) => {
        originalEnd(processed, encoding, (err) => {
          if (callback) callback(err);
          resolve();
        });
      });
    });
  };
}

/**
 * Express middleware that attaches the SSE unmask interceptor to `res`.
 * Reads `req.masking.conversationId` or resolves from queries/parameters.
 *
 * @type {import('express').RequestHandler}
 */
function piiUnmask(req, res, next) {
  const conversationId =
    req.masking?.conversationId ??
    req.body?.conversationId ??
    req.query?.conversationId ??
    req.params?.streamId ??
    req.params?.conversationId;

  if (conversationId) {
    attachUnmaskInterceptor(res, conversationId);
  }

  return next();
}

module.exports = piiUnmask;
module.exports.attachUnmaskInterceptor = attachUnmaskInterceptor;
