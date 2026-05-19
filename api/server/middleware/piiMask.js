'use strict';

/**
 * @file piiMask.js
 * @description Express middleware that intercepts inbound messages, detects PII/secrets,
 * and replaces them with deterministic tokens before the request reaches the LLM.
 *
 * Behaviour:
 *  - If MASKING_ENABLED=false  → pass through immediately
 *  - If a blocking rule fires   → return HTTP 400 with a safe error message
 *  - Otherwise                  → replace req.body.text with masked version
 *                                 and attach req.masking metadata for downstream use
 *
 * Hook order in LibreChat:
 *   requireJwtAuth → checkBan → validateMessageReq → **piiMask** → buildEndpointOption → ...
 *
 * @module server/middleware/piiMask
 */

const { isEnabled } = require('@librechat/api');
const { logger } = require('@librechat/data-schemas');
const { detect } = require('~/server/services/Masking/detector.service');
const { maskText, auditLog } = require('~/server/services/Masking/masking.service');

/**
 * PII masking middleware.
 *
 * Attaches `req.masking` = { maskedText, originalText, conversationId, detectedTypes }
 * so downstream handlers (streaming, etc.) can access metadata.
 *
 * @type {import('express').RequestHandler}
 */
async function piiMask(req, res, next) {
  if (!isEnabled(process.env.MASKING_ENABLED ?? 'true')) {
    return next();
  }

  const text = req.body?.text;
  if (!text || typeof text !== 'string') {
    return next();
  }

  const conversationId = req.body?.conversationId ?? req.query?.conversationId ?? 'unknown';
  const userId = req.user?.id ?? 'anonymous';
  const provider = req.body?.endpoint ?? 'unknown';

  try {
    const matches = detect(text);

    // ── Block high-risk secrets ────────────────────────────────────────────
    const blocking = matches.find((m) => m.action === 'block');
    if (blocking) {
      logger.warn('[piiMask] Blocking high-risk secret', {
        type: blocking.type,
        userId,
        conversationId,
      });
      return res.status(400).json({
        error: 'Message blocked',
        code: 'PII_BLOCKED',
        message:
          'Your message contains a high-risk secret (e.g. AWS key, private key) that cannot be sent to an LLM. Please remove it and try again.',
        type: blocking.type,
      });
    }

    // ── Mask PII ────────────────────────────────────────────────────────────
    const { maskedText } = await maskText(text, conversationId);

    // Write-back masked text to request body so downstream sees clean text
    req.body.text = maskedText;

    if (matches.length > 0) {
      console.log(`\n[TESTING - piiMask] Detected ${matches.length} items.`);
      console.log(`  -> Original: "${text}"`);
      console.log(`  -> Masked:   "${maskedText}"\n`);
    } else {
      console.log(`\n[TESTING - piiMask] Request processed, no PII detected in text.\n`);
    }

    // Attach metadata for streaming unmask handler
    req.masking = {
      originalText: text,
      maskedText,
      conversationId,
      detectedTypes: [...new Set(matches.map((m) => m.type))],
      matchCount: matches.length,
    };

    // ── Audit log (masked only) ──────────────────────────────────────────────
    if (matches.length > 0) {
      auditLog({
        userId,
        conversationId,
        maskedRequest: maskedText,
        provider,
        detectedTypes: req.masking.detectedTypes,
        matchCount: matches.length,
      });
    }

    return next();
  } catch (err) {
    logger.error('[piiMask] Unexpected error in PII masking — passing through unmasked', {
      error: err.message,
      userId,
      conversationId,
    });
    // Graceful degradation: pass through but log critical alert
    logger.error('[piiMask] CRITICAL: PII masking failed — message sent unmasked to LLM', {
      userId,
      conversationId,
    });
    return next();
  }
}

module.exports = piiMask;
