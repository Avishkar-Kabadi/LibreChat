/**
 * OpenAI-compatible API routes for LibreChat agents.
 *
 * Provides a /v1/chat/completions compatible interface for
 * interacting with LibreChat agents remotely via API.
 *
 * Usage:
 *   POST /v1/chat/completions - Chat with an agent
 *   GET /v1/models - List available agents
 *   GET /v1/models/:model - Get agent details
 *
 * Request format:
 *   {
 *     "model": "agent_id_here",
 *     "messages": [{"role": "user", "content": "Hello!"}],
 *     "stream": true
 *   }
 */
const express = require('express');
const {
  OpenAIChatCompletionController,
  ListModelsController,
  GetModelController,
} = require('~/server/controllers/agents/openai');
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
 * Adapter: maps OpenAI-format messages[] into req.body.text so piiMask can
 * inspect it, then writes the masked text back into all user message contents.
 *
 * @type {import('express').RequestHandler}
 */
function openAiPiiAdapter(req, res, next) {
  const messages = req.body?.messages;
  if (!Array.isArray(messages)) {
    return next();
  }
  // Concatenate all user message content for detection
  const userText = messages
    .filter((m) => m.role === 'user')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n');
  req.body._openAiMessages = messages; // stash original
  req.body.text = userText;
  next();
}

/**
 * After piiMask rewrites req.body.text, propagate masked tokens back into
 * the messages array that the LLM controller will actually consume.
 *
 * @type {import('express').RequestHandler}
 */
async function openAiPiiRestore(req, res, next) {
  const original = req.body._openAiMessages;
  if (!Array.isArray(original) || !req.masking) {
    return next();
  }
  const conversationId = req.masking.conversationId;
  try {
    req.body.messages = await Promise.all(
      original.map(async (m) => {
        if (m.role !== 'user') {
          return m;
        }
        if (typeof m.content === 'string') {
          const { maskedText } = await maskText(m.content, conversationId);
          return { ...m, content: maskedText };
        } else if (Array.isArray(m.content)) {
          const content = await Promise.all(
            m.content.map(async (part) => {
              if (part.type === 'text' && typeof part.text === 'string') {
                const { maskedText } = await maskText(part.text, conversationId);
                return { ...part, text: maskedText };
              }
              return part;
            })
          );
          return { ...m, content };
        }
        return m;
      })
    );
    delete req.body._openAiMessages;
    next();
  } catch (err) {
    logger.error('[openai pii restore] Failed to mask messages', err);
    next();
  }
}

const router = express.Router();

router.use(preAuthTenantMiddleware);
router.use(requireRemoteAgentAuth);
router.use(configMiddleware);
router.use(checkRemoteAgentsFeature);

/**
 * @route POST /v1/chat/completions
 * @desc OpenAI-compatible chat completions with agents
 * @access Private (API key auth required)
 *
 * Request body:
 * {
 *   "model": "agent_id",        // Required: The agent ID to use
 *   "messages": [...],          // Required: Array of chat messages
 *   "stream": true,             // Optional: Whether to stream (default: false)
 *   "conversation_id": "...",   // Optional: Conversation ID for context
 *   "parent_message_id": "..."  // Optional: Parent message for threading
 * }
 *
 * Response (streaming):
 * - SSE stream with OpenAI chat.completion.chunk format
 * - Includes delta.reasoning for thinking/reasoning content
 *
 * Response (non-streaming):
 * - Standard OpenAI chat.completion format
 */
router.post(
  '/chat/completions',
  checkAgentPermission,
  openAiPiiAdapter,
  piiMask,
  openAiPiiRestore,
  piiUnmask,
  OpenAIChatCompletionController,
);

/**
 * @route GET /v1/models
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
router.get('/models', ListModelsController);

/**
 * @route GET /v1/models/:model
 * @desc Get details for a specific agent/model
 * @access Private (API key auth required)
 */
router.get('/models/:model', GetModelController);

module.exports = router;
