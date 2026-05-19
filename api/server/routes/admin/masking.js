'use strict';

/**
 * @file masking.js
 * @description Admin API routes for PII masking management.
 *
 * Routes:
 *   GET  /api/admin/masking/rules    - list active rules
 *   POST /api/admin/masking/rules    - add/update a rule
 *   GET  /api/admin/masking/logs     - paginated audit logs (from log file)
 *   POST /api/admin/masking/toggle   - enable/disable masking globally
 *
 * Protected by: requireJwtAuth + requireAdminAccess + maskingRateLimiter
 *
 * @module server/routes/admin/masking
 */

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');

const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const middleware = require('~/server/middleware');

const router = express.Router();

/** Admin-only access check */
const requireAdminAccess = requireCapability(SystemCapabilities.ACCESS_ADMIN);

/**
 * Rate limiter: 100 requests per minute per admin user.
 * Keyed by user ID (from JWT) for per-user limiting.
 */
const maskingRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
 keyGenerator: (req) => {
  if (req.user?.id) return req.user.id;
  return ipKeyGenerator(req);
},
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded', code: 'MASKING_RATE_LIMIT' },
});

/** Path to masking rules JSON */
const RULES_FILE = path.join(__dirname, '../../services/Masking/masking.rules.json');

/** In-process toggle state (mirrors MASKING_ENABLED env) */
let maskingEnabled = process.env.MASKING_ENABLED !== 'false';

// Apply auth + rate limit to all routes in this router
router.use(middleware.requireJwtAuth, requireAdminAccess, maskingRateLimiter);

// ---------------------------------------------------------------------------
// GET /api/admin/masking/rules
// ---------------------------------------------------------------------------

/**
 * @route GET /api/admin/masking/rules
 * @description Returns the active masking rules from masking.rules.json.
 * @access Admin
 */
router.get('/rules', (req, res) => {
  try {
    // Always read from disk so hot-edits are reflected immediately
    const raw = fs.readFileSync(RULES_FILE, 'utf8');
    const ruleset = JSON.parse(raw);
    return res.json({
      enabled: maskingEnabled,
      ...ruleset,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to read rules file', detail: err.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/admin/masking/rules
// ---------------------------------------------------------------------------

/**
 * @route POST /api/admin/masking/rules
 * @description Adds or updates a masking rule by ID.
 * @access Admin
 * @body {{ id: string, label?: string, enabled?: boolean, action?: 'mask'|'block', token?: string, priority?: number }}
 */
router.post('/rules', (req, res) => {
  const { id, label, enabled, action, token, priority, description } = req.body ?? {};

  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Rule id is required and must be a string' });
  }

  if (action && !['mask', 'block'].includes(action)) {
    return res.status(400).json({ error: "action must be 'mask' or 'block'" });
  }

  try {
    const raw = fs.readFileSync(RULES_FILE, 'utf8');
    const ruleset = JSON.parse(raw);

    const existingIdx = ruleset.rules.findIndex((r) => r.id === id);
    if (existingIdx >= 0) {
      // Update existing rule (merge)
      ruleset.rules[existingIdx] = {
        ...ruleset.rules[existingIdx],
        ...(label !== undefined && { label }),
        ...(enabled !== undefined && { enabled }),
        ...(action !== undefined && { action }),
        ...(token !== undefined && { token }),
        ...(priority !== undefined && { priority }),
        ...(description !== undefined && { description }),
      };
    } else {
      // Add new rule
      ruleset.rules.push({ id, label, enabled: enabled ?? true, action: action ?? 'mask', token, priority: priority ?? 100, description });
    }

    fs.writeFileSync(RULES_FILE, JSON.stringify(ruleset, null, 2), 'utf8');

    // Clear require cache so detector.service picks up new rules on next call
    delete require.cache[require.resolve('~/server/services/Masking/masking.rules.json')];

    return res.json({ success: true, rule: ruleset.rules.find((r) => r.id === id) });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update rules file', detail: err.message });
  }
});

// ---------------------------------------------------------------------------
// GET /api/admin/masking/logs
// ---------------------------------------------------------------------------

/**
 * @route GET /api/admin/masking/logs
 * @description Returns paginated audit logs from the pii-audit log file.
 * @access Admin
 * @query {number} page  - 1-based page number (default: 1)
 * @query {number} limit - entries per page (default: 50, max: 200)
 */
router.get('/logs', (req, res) => {
  const logFile = process.env.MASKING_AUDIT_LOG_FILE;
  if (!logFile) {
    return res.json({ entries: [], total: 0, note: 'MASKING_AUDIT_LOG_FILE not configured — logs go to stdout' });
  }

  try {
    const page = Math.max(1, parseInt(req.query.page ?? '1', 10));
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit ?? '50', 10)));

    const raw = fs.readFileSync(logFile, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    const total = lines.length;
    const start = (page - 1) * limit;
    const slice = lines.slice(start, start + limit);

    const entries = slice.map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { raw: line };
      }
    });

    return res.json({ entries, total, page, limit });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to read audit log', detail: err.message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/admin/masking/toggle
// ---------------------------------------------------------------------------

/**
 * @route POST /api/admin/masking/toggle
 * @description Enables or disables PII masking globally (runtime toggle).
 *   Sets the MASKING_ENABLED process env so the middleware reacts immediately
 *   without a server restart (for the current process lifetime only).
 * @access Admin
 * @body {{ enabled: boolean }}
 */
router.post('/toggle', (req, res) => {
  const { enabled } = req.body ?? {};

  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: "'enabled' must be a boolean" });
  }

  maskingEnabled = enabled;
  process.env.MASKING_ENABLED = enabled ? 'true' : 'false';

  return res.json({ success: true, maskingEnabled });
});

module.exports = router;
