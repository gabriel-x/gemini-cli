# OpenAI API Compatibility Support

## Overview

Gemini CLI now supports integration with OpenAI-compatible API backends,
allowing you to use any LLM backend that implements the OpenAI Chat Completions
API standard. This includes services like Vertex AI with OpenAI compatibility
mode, Azure OpenAI, local LLMs with OpenAI-compatible wrappers, and many others.

## Features

### Supported Capabilities

- ✅ **Streaming and non-streaming responses**
- ✅ **Tool calling (function calling)**
- ✅ **System instructions**
- ✅ **Temperature control**
- ✅ **Token usage tracking**
- ✅ **Multi-turn conversations**
- ✅ **Custom authentication headers**
- ✅ **Thought signature preservation** (for compatible backends)

### Limitations

- ❌ **Embedding generation**: Not supported (use native Gemini API for
  embeddings)
- ⚠️ **Token counting**: Estimated based on character count (4 chars ≈ 1 token)

## Configuration

### Environment Variables

To enable OpenAI API compatibility, configure the following environment
variables in your `.env` file:

| Variable             | Required | Description                                      | Example                     |
| -------------------- | -------- | ------------------------------------------------ | --------------------------- |
| `GEMINI_BASE_URL`    | Yes      | Base URL of your OpenAI-compatible API endpoint  | `https://api.openai.com/v1` |
| `GEMINI_API_COMPAT`  | Yes      | Must be set to `openai`                          | `openai`                    |
| `GEMINI_API_KEY`     | Yes      | Your API key for authentication                  | `sk-...`                    |
| `GEMINI_AUTH_HEADER` | No       | Custom authentication header name                | `Authorization` (default)   |
| `GEMINI_AUTH_SCHEME` | No       | Authentication scheme (for Authorization header) | `Bearer` (default)          |
| `OPENAI_MODEL`       | No       | Override model name sent to API                  | `gpt-4`                     |
| `OPENAI_TOOL_CHOICE` | No       | Force tool usage behavior                        | `auto`, `required`, `none`  |

### Example Configuration

#### OpenAI

```bash
# .env file
GEMINI_BASE_URL=https://api.openai.com/v1
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=sk-your-openai-api-key-here
OPENAI_MODEL=gpt-4-turbo
```

#### Azure OpenAI

```bash
# .env file
GEMINI_BASE_URL=https://your-resource.openai.azure.com/openai/deployments/your-deployment-name
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=your-azure-api-key
GEMINI_AUTH_HEADER=api-key
```

#### Vertex AI (OpenAI Compatibility Mode)

```bash
# .env file
GEMINI_BASE_URL=https://your-project.aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/LOCATION
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=your-vertex-ai-token
GEMINI_AUTH_HEADER=Authorization
GEMINI_AUTH_SCHEME=Bearer
```

#### Local LLM (e.g., Ollama with OpenAI compatibility)

```bash
# .env file
GEMINI_BASE_URL=http://localhost:11434/v1
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=ollama  # Some implementations don't require a real key
OPENAI_MODEL=llama3
```

## Installation and Setup

### Prerequisites

1. **Node.js**: Version 20 or higher
2. **Gemini CLI**: Installed and accessible
3. **OpenAI-compatible API**: Access to an endpoint that supports the OpenAI
   Chat Completions API

### Setup Steps

1. **Create or edit your `.env` file** in your project directory:

   ```bash
   cd your-project-directory
   touch .env
   ```

2. **Add the required environment variables** as shown in the
   [Example Configuration](#example-configuration) section above.

3. **Verify the configuration** by running:

   ```bash
   gemini --version
   ```

   If configured correctly, Gemini CLI will use your OpenAI-compatible backend
   for all requests.

### Corporate Network Configuration

If you're behind a corporate proxy or using self-signed certificates:

1. **Set up SSL certificate trust** (if using corporate CA):

   ```bash
   export NODE_EXTRA_CA_CERTS=/path/to/corporate-ca-bundle.pem
   ```

2. **Configure proxy** (if needed):

   Add to your `.env`:

   ```bash
   GEMINI_PROXY=http://your-proxy:port
   ```

## Technical Implementation

### Architecture

The OpenAI compatibility layer is implemented in
`packages/core/src/core/openaiCompatibleGenerator.ts` and provides:

1. **Request translation**: Converts Gemini API format to OpenAI Chat
   Completions format
2. **Response translation**: Converts OpenAI responses back to Gemini format
3. **Tool call handling**: Maps between Gemini's FunctionCall and OpenAI's
   tool_calls
4. **Streaming support**: Implements Server-Sent Events (SSE) parsing for
   streaming responses

### Key Components

#### Request Mapping

- **System instructions** → `system` role message
- **User/model turns** → `user`/`assistant` messages
- **Function calls** → `tool_calls` with unique IDs
- **Function responses** → `tool` role messages with `tool_call_id`

#### Response Mapping

- **`choices[0].message.content`** → `candidates[0].content.parts[0].text`
- **`choices[0].message.tool_calls`** → `candidates[0].content.parts` with
  `functionCall`
- **`usage`** → `usageMetadata`

#### Thought Signature Support

For backends that support extended metadata (like Vertex AI):

- **`extra_content`** fields are preserved and mapped to `thought_signature` in
  Parts
- **Dummy signatures** are generated when needed for backend compatibility using
  the official `skip_thought_signature_validator` value
- Tool call IDs are preserved across conversation turns

### Streaming Implementation

The streaming implementation:

1. Reads Server-Sent Events (SSE) from the `/chat/completions` endpoint
2. Buffers partial tool calls and assembles them incrementally
3. Yields text chunks as they arrive
4. Flushes complete tool calls when the stream ends

## Usage Examples

### Basic Chat

```bash
gemini
```

Then interact naturally:

```
You: What is the capital of France?
Assistant: The capital of France is Paris.
```

### Tool Calling

Tools work automatically with OpenAI-compatible backends that support function
calling:

```bash
gemini "Search for all TODO comments in the codebase"
```

The assistant will use the `search_file_content` tool to find TODOs.

### Custom Model Selection

Override the model per request:

```bash
OPENAI_MODEL=gpt-4-turbo gemini "Explain quantum computing"
```

## Troubleshooting

### Common Issues

#### "Error creating contentGenerator"

**Cause**: Missing or incorrect environment variables.

**Solution**: Verify that `GEMINI_BASE_URL`, `GEMINI_API_COMPAT=openai`, and
`GEMINI_API_KEY` are all set correctly.

#### "OpenAI API error: 401 Unauthorized"

**Cause**: Invalid or expired API key.

**Solution**: Check that your `GEMINI_API_KEY` is correct and has the necessary
permissions.

#### "Error parsing SSE JSON"

**Cause**: The backend is not returning properly formatted Server-Sent Events.

**Solution**:

- Verify that your `GEMINI_BASE_URL` points to an OpenAI-compatible endpoint
- Check the debug logs in `debug_sse_v2.log` and `debug_factory.log` for details

#### "params must have required property 'pattern'"

**Cause**: The LLM is not providing all required parameters when calling tools.

**Solution**: This is expected for the first attempt. The tool descriptions have
been optimized to minimize this, and the LLM will retry with correct parameters.

### Debug Logging

Debug logs are automatically written to:

- **`debug_factory.log`**: ContentGenerator initialization logs
- **`debug_sse_v2.log`**: Streaming response logs

Check these files for detailed information about requests and responses.

### Network Debugging

To debug network issues with `curl`:

```bash
curl -X POST "https://your-api-endpoint/v1/chat/completions" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4",
    "messages": [{"role": "user", "content": "Hello"}],
    "stream": false
  }'
```

## Advanced Configuration

### Custom Headers

For backends requiring custom headers:

```bash
# .env
GEMINI_AUTH_HEADER=X-Custom-Auth
GEMINI_API_KEY=your-custom-token
```

### Model Overrides

Set a different default model:

```bash
# .env
OPENAI_MODEL=gpt-4-turbo-preview
```

### Tool Choice Control

Force the model to use tools:

```bash
# .env
OPENAI_TOOL_CHOICE=required
```

## Best Practices

1. **Keep API keys secure**: Never commit `.env` files to version control
2. **Use specific models**: Specify `OPENAI_MODEL` for consistent behavior
3. **Monitor token usage**: Check `usageMetadata` in responses
4. **Handle errors gracefully**: OpenAI-compatible backends may have different
   error formats
5. **Test streaming**: Verify streaming works with your backend before
   production use

## Security Considerations

### API Key Management

- Store API keys in `.env` files, not in code
- Use environment-specific `.env` files (`.env.local`, `.env.production`)
- Rotate keys regularly

### Corporate Environments

- Use `NODE_EXTRA_CA_CERTS` for corporate CAs
- Configure `GEMINI_PROXY` for proxy requirements
- Verify SSL certificates are properly trusted

### Network Security

- Always use HTTPS endpoints in production
- Validate that `GEMINI_BASE_URL` points to trusted domains
- Monitor API usage for anomalies

## Migration Guide

### From Native Gemini API

1. Add the three required environment variables
2. Optionally set `OPENAI_MODEL` to your preferred model
3. No code changes required

### From OpenAI SDK

1. Remove OpenAI SDK dependencies
2. Configure Gemini CLI with OpenAI compatibility mode
3. Use `gemini` command instead of OpenAI SDK calls

## References

- **OpenAI Chat Completions API**:
  https://platform.openai.com/docs/api-reference/chat
- **Implementation**: `packages/core/src/core/openaiCompatibleGenerator.ts`
- **Configuration Factory**: `packages/core/src/core/contentGenerator.ts`
- **Tool Descriptions**:
  [Tool Description Optimization](./tool-description-optimization.md)

## Future Enhancements

### Planned Features

- Streaming embeddings support
- Vision model support (image inputs)
- Audio model support
- Better token counting using model-specific tokenizers
- Multiple backend fallback support

### Known Limitations

- Token counting is estimated, not exact
- Embeddings are not supported
- Some advanced Gemini features may not translate to OpenAI format

## Support

For issues specific to OpenAI compatibility:

1. Check debug logs (`debug_factory.log`, `debug_sse_v2.log`)
2. Verify your backend implements the OpenAI Chat Completions API correctly
3. Open an issue on GitHub with logs and configuration (redact sensitive data)

For general Gemini CLI support, see the [FAQ](../faq.md) and
[Troubleshooting](../troubleshooting.md) guides.
