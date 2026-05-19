# PII & Secret Masking System — LibreChat Integration

> **ODA (Optimum Data Analytics) — v1.0.0**
> A reversible, auditable PII & secret masking layer for LibreChat with a red→purple→blue brand theme.

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Setup & Configuration](#setup--configuration)
4. [Environment Variables](#environment-variables)
5. [How Masking Works](#how-masking-works)
6. [How to Extend Rules](#how-to-extend-rules)
7. [Admin API Reference](#admin-api-reference)
8. [UI Branding](#ui-branding)
9. [Running Tests](#running-tests)
10. [Security Considerations](#security-considerations)

---

## Overview

This system intercepts outbound user messages, detects and masks Personally Identifiable Information (PII) and secrets before they reach the LLM, then re-injects the original values back into the model's response before it is streamed to the user.

**Key properties:**
- **Reversible** — tokens are stored encrypted (AES-256-GCM) in Redis per conversation
- **Deterministic** — the same PII value always gets the same token within a conversation (`[EMAIL_1]`, `[PHONE_1]`, …)
- **Auditable** — every masking event is logged (masked version only — never raw PII)
- **Graceful degradation** — if Redis is down, messages pass through unmasked with a CRITICAL log alert
- **Extensible** — add new rules in `masking.rules.json` without restarting

---

## Architecture

```
User Message
    │
    ▼
┌─────────────────────────────────────┐
│  piiMask middleware                 │  api/server/middleware/piiMask.js
│  1. detect() — scan for PII/secrets │
│  2. Block high-risk → HTTP 400      │
│  3. Mask PII → [EMAIL_1] tokens     │
│  4. Vault originals in Redis (enc.) │
│  5. Audit log (masked only)         │
└─────────────────────────────────────┘
    │  req.body.text = masked
    ▼
  LLM API  (never sees raw PII)
    │
    ▼
┌─────────────────────────────────────┐
│  piiUnmask SSE interceptor          │  api/server/middleware/piiUnmask.js
│  Patches res.write() to replace     │
│  tokens → originals before SSE send │
└─────────────────────────────────────┘
    │
    ▼
Browser (sees unmasked response)
```

### File Map

| File | Purpose |
|------|---------|
| `api/server/middleware/piiMask.js` | Request-side masking middleware |
| `api/server/middleware/piiUnmask.js` | SSE response unmask interceptor |
| `api/server/services/Masking/detector.service.js` | PII/secret detection engine |
| `api/server/services/Masking/masking.service.js` | Orchestration, tokenization, audit |
| `api/server/services/Masking/tokenVault.service.js` | Redis vault with AES-256-GCM |
| `api/server/services/Masking/crypto.service.js` | Encryption primitives |
| `api/server/services/Masking/masking.rules.json` | Default ruleset |
| `api/server/routes/admin/masking.js` | Admin API routes |

---

## Setup & Configuration

### 1. Generate encryption key

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy the output into your `.env`:

```env
MASKING_VAULT_ENCRYPTION_KEY=<64-char hex string>
```

### 2. Enable Redis (recommended)

```env
USE_REDIS=true
REDIS_URI=redis://127.0.0.1:6379
```

> **Without Redis:** The system falls back to an in-process Map. This works for single-instance deployments but vault data is lost on restart.

### 3. Merge masking env vars

Copy variables from `.env.masking.example` into your main `.env`:

```env
MASKING_ENABLED=true
MASKING_VAULT_ENCRYPTION_KEY=<your key>
MASKING_VAULT_TTL_SECONDS=3600
MASKING_AUDIT_LOG_LEVEL=info
# MASKING_AUDIT_LOG_FILE=/var/log/librechat/pii-audit.log
```

### 4. Hook piiMask into message routes

In each message route (e.g. `api/server/routes/messages.js`), add the middleware:

```js
const { piiMask, piiUnmask, requireJwtAuth } = require('~/server/middleware');

router.post('/',
  requireJwtAuth,
  piiMask,       // ← mask before processing
  piiUnmask,     // ← attach SSE unmask interceptor
  messageController,
);
```

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `MASKING_ENABLED` | `true` | Master toggle — `false` = full pass-through |
| `MASKING_VAULT_ENCRYPTION_KEY` | *(required)* | 64-char hex, 32-byte AES key |
| `MASKING_VAULT_TTL_SECONDS` | `3600` | Redis TTL for vault entries |
| `MASKING_AUDIT_LOG_LEVEL` | `info` | pino log level |
| `MASKING_AUDIT_LOG_FILE` | stdout | Path for audit log file (JSON lines) |
| `MASKING_ADMIN_RATE_LIMIT` | `100` | Admin API requests/min per user |

---

## How Masking Works

### Detection

The `detector.service.js` runs a prioritised set of rules:

| Rule ID | Action | Detection Method |
|---------|--------|-----------------|
| `AWS_KEY` | **block** | Regex `AKIA*` prefix |
| `AWS_SECRET` | **block** | 40-char base62 |
| `PRIVATE_KEY` | **block** | PEM header/footer |
| `ENV_SECRET` | **block** | `KEY=VALUE` patterns |
| `EMAIL` | mask | RFC-5321 regex |
| `PHONE` | mask | libphonenumber-js |
| `CREDIT_CARD` | mask | Regex + Luhn check |
| `IBAN` | mask | Country+checkdigit regex |
| `URL` | mask | https?:// regex |
| `ID_NUMBER` | mask | SSN regex |
| `API_KEY` | mask | High-entropy pattern |
| `TOKEN` | mask | JWT regex |

### Tokenization

Each unique PII value in a conversation gets a deterministic token:

```
alice@example.com  →  [EMAIL_1]
bob@example.com    →  [EMAIL_2]
alice@example.com  →  [EMAIL_1]   (same value = same token)
```

### Vault Storage

Tokens are stored in Redis as:

```
Key: vault:{conversationId}
Value: { "[EMAIL_1]": "base64iv:base64tag:base64ciphertext", ... }
TTL: MASKING_VAULT_TTL_SECONDS
```

Each value is independently AES-256-GCM encrypted.

---

## How to Extend Rules

### Add a new regex rule

1. Open `api/server/services/Masking/masking.rules.json`
2. Add your rule entry:

```json
{
  "id": "PASSPORT",
  "label": "Passport Number",
  "enabled": true,
  "action": "mask",
  "token": "PASSPORT",
  "priority": 55,
  "description": "Detects US/EU passport numbers"
}
```

3. Add the pattern to `detector.service.js`:

```js
PATTERNS.PASSPORT = /\b[A-Z]{1,2}\d{6,9}\b/g;
```

4. Done — no restart needed (rules are read from disk on each request).

### Add a blocking rule (e.g. Stripe secret key)

```json
{
  "id": "STRIPE_SECRET",
  "label": "Stripe Secret Key",
  "enabled": true,
  "action": "block",
  "priority": 5,
  "description": "Stripe secret keys — BLOCKED"
}
```

```js
PATTERNS.STRIPE_SECRET = /\bsk_live_[A-Za-z0-9]{24,}\b/g;
```

### Update rules at runtime (Admin API)

```bash
curl -X POST /api/admin/masking/rules \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{"id":"PASSPORT","enabled":true,"action":"mask","priority":55}'
```

---

## Admin API Reference

All routes require admin JWT and are rate-limited to 100 req/min.

### `GET /api/admin/masking/rules`
Returns the current ruleset with global enabled state.

### `POST /api/admin/masking/rules`
Adds or updates a rule by `id`. Body fields: `id`, `label`, `enabled`, `action`, `token`, `priority`, `description`.

### `GET /api/admin/masking/logs`
Paginated audit log entries.
Query params: `page` (default: 1), `limit` (default: 50, max: 200).

### `POST /api/admin/masking/toggle`
Enables or disables masking globally at runtime.
Body: `{ "enabled": true | false }`

---

## UI Branding

The ODA brand gradient (`#FF1A1A → #B020B8 → #2563EB`) is applied via CSS custom properties in `client/src/style.css`.

### Token reference

| Token | Light | Dark | Usage |
|-------|-------|------|-------|
| `--oda-primary` | `#FF1A1A` | `#FF4D4F` | CTA buttons, alerts |
| `--oda-secondary` | `#B020B8` | `#C026D3` | Sidebar active, rings |
| `--oda-accent` | `#2563EB` | `#3B82F6` | Links, focus indicators |
| `--oda-gradient` | diagonal | diagonal | Card borders, hero |
| `--oda-gradient-h` | horizontal | horizontal | Buttons, progress bars |
| `--oda-gradient-subtle` | low-opacity | low-opacity | Hover backgrounds |
| `--oda-ring` | `rgba(176,32,184,0.35)` | `rgba(192,38,211,0.4)` | Focus rings |

### Utility classes

| Class | Effect |
|-------|--------|
| `.btn-oda-gradient` | Full gradient button with hover lift |
| `.oda-gradient-text` | Gradient text (clip technique) |
| `.oda-header-bar` | 3px gradient top bar |
| `.oda-sidebar-active` | Subtle gradient highlight for active items |
| `.oda-focus-ring` | Brand-colour focus ring on `:focus-visible` |
| `.oda-theme-toggle` | Round light/dark toggle button |
| `.oda-shimmer` | Loading shimmer animation |
| `.masking-badge-block` | Red pill badge for BLOCK rules |
| `.masking-badge-mask` | Gradient pill badge for MASK rules |

---

## Running Tests

```bash
# From LibreChat root
cd api
npm run test:ci -- --testPathPattern=services/Masking
```

Or directly with Jest:

```bash
npx jest api/server/services/Masking/__tests__/
```

---

## Security Considerations

1. **No raw PII in logs** — pino redaction config strips `originalRequest`, `req.body`, token/password fields before writing.
2. **No raw PII in HTTP errors** — blocking responses return only the `type` field, never the matched value.
3. **AES-256-GCM with random IV** — each vault entry uses a unique IV; two identical values produce different ciphertexts.
4. **Key rotation** — to rotate `MASKING_VAULT_ENCRYPTION_KEY`, flush Redis (`MASKING` namespace) and restart. In-flight conversations will lose unmask capability for existing tokens.
5. **Redis TLS** — use `rediss://` URI and set `REDIS_CA` for encrypted-in-transit vault storage.
6. **Rate limiting** — Admin API is limited to 100 req/min per user to prevent brute-force rule discovery.
