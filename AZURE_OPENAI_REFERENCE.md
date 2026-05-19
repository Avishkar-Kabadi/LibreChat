# Azure OpenAI Models & Endpoints Reference

## Current Deployment Configuration

Your LibreChat instance is configured to connect to Azure OpenAI via:
- **APIM Endpoint**: `https://apim-oda-qa-aishared-eus2.azure-api.net`
- **Region**: East US 2 (eus2)
- **Authentication**: API Key via `AZURE_APIM_KEY`

---

## Available Models

| Model | Deployment Name | API Version | Use Case | Status |
|-------|-----------------|-------------|----------|--------|
| **GPT-5** | `gpt-5` | `2025-08-07` | General chat, coding, analysis | ✅ Active |
| **GPT-5.1 Chat** | `gpt-5.1-chat` | `2025-11-13` | Optimized for conversations | ✅ Active |
| **GPT-5.2** | `gpt-5.2` | `2025-12-11` | Latest improvements | ✅ Active |
| **GPT-5.2 Chat** | `gpt-5.2-chat` | `2026-02-10` | Chat-optimized variant | ✅ Active |
| **GPT-5.4** | `gpt-5.4` | `2026-03-05` | Highest capability | ✅ Active |
| **GPT-5.4 Mini** | `gpt-5.4-mini` | `2026-03-17` | Fast, cost-effective | ✅ Active |

---

## API Endpoints

### Base URL Pattern
```
https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments/{DEPLOYMENT_NAME}/{OPERATION}?api-version={VERSION}
```

### Chat Completions

**Endpoint**:
```
POST https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments/{DEPLOYMENT_NAME}/chat/completions?api-version={VERSION}
```

**Headers**:
```
api-key: {AZURE_APIM_KEY}
Content-Type: application/json
```

**Request Body**:
```json
{
  "messages": [
    {
      "role": "system",
      "content": "You are a helpful assistant."
    },
    {
      "role": "user",
      "content": "What is 2+2?"
    }
  ],
  "temperature": 0.7,
  "max_tokens": 100,
  "stream": false
}
```

**Example Response**:
```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "created": 1234567890,
  "model": "gpt-5",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "2+2 equals 4."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 20,
    "completion_tokens": 10,
    "total_tokens": 30
  }
}
```

### Streaming Chat Completions

**Same endpoint with**:
```json
{
  "stream": true
}
```

**Response**: Server-Sent Events (SSE) with `data: {...}` chunks

---

## LibreChat Configuration

### Current librechat.yaml Setup

```yaml
endpoints:
  azureOpenAI:
    titleConvo: true           # Use first message for conversation title
    titleModel: "gpt-5"        # Model for generating titles
    plugins: true              # Enable plugins/code execution
    groups:
      - group: "gpt-5"
        apiKey: "${AZURE_APIM_KEY}"
        baseURL: "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
        version: "2025-08-07"
        serverless: true       # Serverless compute (auto-scaling)
        models:
          gpt-5:
            deploymentName: gpt-5
```

### Adding New Models

To add a model to the UI, add it to the `models` section:

```yaml
endpoints:
  azureOpenAI:
    groups:
      - group: "gpt-5.4-cluster"
        apiKey: "${AZURE_APIM_KEY}"
        baseURL: "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
        version: "2026-03-05"
        serverless: true
        models:
          gpt-5.4:
            deploymentName: gpt-5.4
          gpt-5.4-mini:
            deploymentName: gpt-5.4-mini
```

---

## Advanced Features

### 1. Function Calling (Tools)

OpenAI Functions allow the model to request tool execution.

**Example**: Math calculation tool

```json
{
  "messages": [...],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "calculate",
        "description": "Perform math calculations",
        "parameters": {
          "type": "object",
          "properties": {
            "expression": {
              "type": "string",
              "description": "Math expression to evaluate"
            }
          },
          "required": ["expression"]
        }
      }
    }
  ],
  "tool_choice": "auto"
}
```

### 2. Vision Capabilities

If using a vision-enabled model:

```json
{
  "messages": [
    {
      "role": "user",
      "content": [
        {
          "type": "text",
          "text": "What's in this image?"
        },
        {
          "type": "image_url",
          "image_url": {
            "url": "https://example.com/image.jpg"
          }
        }
      ]
    }
  ]
}
```

### 3. Temperature & Sampling

Control response randomness:

```json
{
  "temperature": 0.7,      // 0 (deterministic) to 2 (random)
  "top_p": 0.95,          // Nucleus sampling
  "frequency_penalty": 0.5, // Reduce repetition
  "presence_penalty": 0.5   // Encourage new topics
}
```

### 4. Token Limits

```json
{
  "max_tokens": 2000,     // Max response length
  "max_completion_tokens": 1000  // Same thing (newer API)
}
```

---

## Monitoring & Troubleshooting

### Check API Health

```bash
curl -X GET \
  "https://apim-oda-qa-aishared-eus2.azure-api.net/status" \
  -H "api-key: $AZURE_APIM_KEY"
```

### Common Errors

| Error | Cause | Solution |
|-------|-------|----------|
| `401 Unauthorized` | Invalid API key | Check `AZURE_APIM_KEY` |
| `404 Not Found` | Wrong deployment name | Verify deployment name exists |
| `429 Too Many Requests` | Rate limit exceeded | Implement backoff/retry |
| `500 Internal Server Error` | API issue | Check Azure Status page |
| `Timeout` | Slow response | Increase timeout, check model load |

### Logging

LibreChat logs Azure API calls to: `./logs/`

Enable debug logging:
```bash
export DEBUG_OPENAI_REQUESTS=true
npm run backend:dev
```

---

## Cost Optimization

### 1. Model Selection
- Use **gpt-5.4-mini** for simple tasks (cheaper)
- Use **gpt-5.4** for complex reasoning
- Use **gpt-5** for balanced cost/performance

### 2. Deployment Strategy
- **Serverless** (current): Pay-per-token, auto-scaling
- Consider **dedicated capacity** for high volume

### 3. Request Optimization
```json
{
  "temperature": 0,           // Lower temp = faster inference
  "max_tokens": 500,         // Limit response length
  "stream": true             // Stream tokens for UX
}
```

### 4. Caching Strategies
- Implement prompt caching for repeated requests
- Cache user session context
- Reuse conversation history

---

## Rate Limits & Quotas

| Limit | Value |
|-------|-------|
| RPM (Requests/minute) | Depends on capacity |
| TPM (Tokens/minute) | Depends on capacity |
| Concurrent requests | Auto-scaled |
| Max tokens per request | 128,000 |
| Max response tokens | ~4,000 (varies by model) |

---

## Performance Benchmarks

### Expected Response Times (serverless)

| Scenario | Latency |
|----------|---------|
| Cold start (first call) | 10-15s |
| Warm call (short response) | 500ms-2s |
| Streaming (per token) | 50-100ms |
| Long response (2000 tokens) | 10-30s |

---

## Integration Examples

### Python

```python
from openai import AzureOpenAI

client = AzureOpenAI(
    api_key="<your-api-key>",
    api_version="2025-08-07",
    azure_endpoint="https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
)

message = client.chat.completions.create(
    model="gpt-5",
    messages=[
        {"role": "user", "content": "Hello!"}
    ]
)

print(message.choices[0].message.content)
```

### JavaScript/Node.js

```javascript
const { AzureOpenAI } = require("openai");

const client = new AzureOpenAI({
  apiKey: process.env.AZURE_APIM_KEY,
  apiVersion: "2025-08-07",
  baseURL: "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
});

const message = await client.chat.completions.create({
  model: "gpt-5",
  messages: [
    { role: "user", content: "Hello!" }
  ]
});

console.log(message.choices[0].message.content);
```

### cURL

```bash
curl -X POST \
  "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments/gpt-5/chat/completions?api-version=2025-08-07" \
  -H "api-key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "messages": [
      {"role": "user", "content": "What is the capital of France?"}
    ],
    "temperature": 0.7
  }'
```

---

## Fallback Models

Your `librechat.yaml` also includes Anthropic Claude:

```yaml
endpoints:
  anthropic:
    models:
      - claude-opus-4-1
      - claude-sonnet-4-5
```

Use this as fallback if Azure OpenAI has issues:

```yaml
endpoints:
  azureOpenAI:
    # ... configuration
  anthropic:
    # ... configuration
```

Users can select which endpoint/model to use from the UI.

---

## Support & Documentation

- **Azure OpenAI**: https://learn.microsoft.com/azure/ai-services/openai/
- **OpenAI API Docs**: https://platform.openai.com/docs/api-reference
- **LibreChat Docs**: https://www.librechat.ai/docs
- **APIM Status**: Check Azure Portal for service health

---

**Last Updated**: May 2026
**API Version**: 2025-08-07 (and newer)
