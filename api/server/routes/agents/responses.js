/**
 * Open Responses API routes for LibreChat agents.
 *
 * Implements the Open Responses specification for a forward-looking,
 * agentic API that uses items as the fundamental unit and semantic
 * streaming events.
 *
 * Usage:
 *   POST /v1/responses - Create a response
 *   GET /v1/models - List available agents
 *
 * Request format:
 *   {
 *     "model": "agent_id_here",
 *     "input": "Hello!" or [{ type: "message", role: "user", content: "Hello!" }],
 *     "stream": true,
 *     "previous_response_id": "optional_conversation_id"
 *   }
 *
 * @see https://openresponses.org/specification
 */
const express = require('express');
const {
  createResponse,
  getResponse,
  listModels,
} = require('~/server/controllers/agents/responses');
const { configMiddleware, piiMask, piiUnmask } = require('~/server/middleware');
const { maskText } = require('~/server/services/Masking/masking.service');
const { logger } = require('@librechat/data-schemas');
const {
  checkAgentPermission,
  preAuthTenantMiddleware,
  requireRemoteAgentAuth,
  checkRemoteAgentsFeature,
} = require('./middleware');

/**
 * Adapter: maps Open Responses API `input` field into req.body.text so piiMask
 * can detect PII, then restores the masked result back to req.body.input.
 *
 * @type {import('express').RequestHandler}
 */
function responsesPiiAdapter(req, res, next) {
  const input = req.body?.input;
  if (!input) {
    return next();
  }
  const inputText =
    typeof input === 'string'
      ? input
      : Array.isArray(input)
        ? input
            .filter((item) => item?.role === 'user')
            .map((item) =>
              typeof item.content === 'string' ? item.content : JSON.stringify(item.content),
            )
            .join('\n')
        : JSON.stringify(input);
  req.body._responsesInput = input;
  req.body.text = inputText;
  next();
}

/**
 * After piiMask rewrites req.body.text, write the masked value back to req.body.input.
 *
 * @type {import('express').RequestHandler}
 */
async function responsesPiiRestore(req, res, next) {
  const original = req.body._responsesInput;
  if (!original || !req.masking) {
    return next();
  }
  const conversationId = req.masking.conversationId;
  try {
    if (typeof original === 'string') {
      const { maskedText } = await maskText(original, conversationId);
      req.body.input = maskedText;
    } else if (Array.isArray(original)) {
      req.body.input = await Promise.all(
        original.map(async (item) => {
          if (item?.role !== 'user') {
            return item;
          }
          if (typeof item.content === 'string') {
            const { maskedText } = await maskText(item.content, conversationId);
            return { ...item, content: maskedText };
          } else if (Array.isArray(item.content)) {
            const content = await Promise.all(
              item.content.map(async (part) => {
                if (part.type === 'text' && typeof part.text === 'string') {
                  const { maskedText } = await maskText(part.text, conversationId);
                  return { ...part, text: maskedText };
                }
                return part;
              })
            );
            return { ...item, content };
          }
          return item;
        })
      );
    }
    delete req.body._responsesInput;
    next();
  } catch (err) {
    logger.error('[responses pii restore] Failed to mask input', err);
    next();
  }
}

const router = express.Router();

router.use(preAuthTenantMiddleware);
router.use(requireRemoteAgentAuth);
router.use(configMiddleware);
router.use(checkRemoteAgentsFeature);

/**
 * @route POST /v1/responses
 * @desc Create a model response following Open Responses specification
 * @access Private (API key auth required)
 *
 * Request body:
 * {
 *   "model": "agent_id",                // Required: The agent ID to use
 *   "input": "..." | [...],             // Required: String or array of input items
 *   "stream": true,                     // Optional: Whether to stream (default: false)
 *   "previous_response_id": "...",      // Optional: Previous response for continuation
 *   "instructions": "...",              // Optional: Additional instructions
 *   "tools": [...],                     // Optional: Additional tools
 *   "tool_choice": "auto",              // Optional: Tool choice mode
 *   "max_output_tokens": 4096,          // Optional: Max tokens
 *   "temperature": 0.7                  // Optional: Temperature
 * }
 *
 * Response (streaming):
 * - SSE stream with semantic events:
 *   - response.in_progress
 *   - response.output_item.added
 *   - response.content_part.added
 *   - response.output_text.delta
 *   - response.output_text.done
 *   - response.function_call_arguments.delta
 *   - response.output_item.done
 *   - response.completed
 *   - [DONE]
 *
 * Response (non-streaming):
 * {
 *   "id": "resp_xxx",
 *   "object": "response",
 *   "created_at": 1234567890,
 *   "status": "completed",
 *   "model": "agent_id",
 *   "output": [...],                    // Array of output items
 *   "usage": { ... }
 * }
 */
router.post(
  '/',
  checkAgentPermission,
  responsesPiiAdapter,
  piiMask,
  responsesPiiRestore,
  piiUnmask,
  createResponse,
);

/**
 * @route GET /v1/responses/models
 * @desc List available agents as models
 * @access Private (API key auth required)
 *
 * Response:
 * {
 *   "object": "list",
 *   "data": [
 *     {
 *       "id": "agent_id",
 *       "object": "model",
 *       "name": "Agent Name",
 *       "provider": "openai",
 *       ...
 *     }
 *   ]
 * }
 */
router.get('/models', listModels);

/**
 * @route GET /v1/responses/:id
 * @desc Retrieve a stored response by ID
 * @access Private (API key auth required)
 *
 * Response:
 * {
 *   "id": "resp_xxx",
 *   "object": "response",
 *   "created_at": 1234567890,
 *   "status": "completed",
 *   "model": "agent_id",
 *   "output": [...],
 *   "usage": { ... }
 * }
 */
router.get('/:id', getResponse);

module.exports = router;
