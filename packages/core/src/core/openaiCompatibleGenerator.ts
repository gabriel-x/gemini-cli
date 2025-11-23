/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  CountTokensParameters,
  CountTokensResponse,
  EmbedContentParameters,
  EmbedContentResponse,
  GenerateContentParameters,
  GenerateContentResponse,
  GenerateContentResponseUsageMetadata,
  Content,
  Tool,
  Part,
  FunctionCall, // Add this
} from '@google/genai';
import { FinishReason } from '@google/genai';

import type { ContentGenerator } from './contentGenerator.js';
import * as fs from 'node:fs';
import * as path from 'node:path';

type OpenAIMessage = {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content?: string | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
  name?: string;
};

type OpenAIToolCall = {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
  provider_specific_fields?: unknown;
};

type OpenAITool = {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

type OpenAIChatRequest = {
  model: string;
  messages: OpenAIMessage[];
  tools?: OpenAITool[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
};

type OpenAIUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

type OpenAIChatResponse = {
  id?: string;
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason?: string;
  }>;
  usage?: OpenAIUsage;
};

export class OpenAICompatibleContentGenerator implements ContentGenerator {
  constructor(
    private readonly baseUrl: string,
    private readonly headers: Record<string, string>,
  ) {}

  private toOpenAIMessages(req: GenerateContentParameters): OpenAIMessage[] {
    const messages: OpenAIMessage[] = [];
    const sys = req.config?.systemInstruction;
    if (sys && typeof sys === 'string' && sys.trim()) {
      messages.push({ role: 'system', content: sys });
    } else if (sys && typeof sys === 'object') {
      // @ts-expect-error parts exists on Content
      const parts = (sys as Content).parts;
      if (parts) {
        const text = parts.map((p: Part) => p.text).join('');
        if (text) messages.push({ role: 'system', content: text });
      }
    }

    for (const c of req.contents as Content[]) {
      const role = c.role === 'user' ? 'user' : 'assistant';

      // Handle function calls (model -> tool)
      const functionCalls =
        c.parts?.filter((p) => !!p.functionCall).map((p) => p.functionCall!) ||
        [];
      if (functionCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: null,
          tool_calls: functionCalls.map((fc) => ({
            id: `call_${fc.name}_${Date.now()}`, // OpenAI requires an ID, but Gemini history might not have it preserved perfectly.
            type: 'function',
            function: {
              name: fc.name || 'unknown', // Ensure name is a string
              arguments: JSON.stringify(fc.args),
            },
            provider_specific_fields: (
              fc as unknown as { provider_specific_fields?: unknown }
            ).provider_specific_fields,
          })),
        });
        continue;
      }

      // Handle function responses (tool -> model)
      const functionResponses =
        c.parts
          ?.filter((p) => !!p.functionResponse)
          .map((p) => p.functionResponse!) || [];
      if (functionResponses.length > 0) {
        for (const fr of functionResponses) {
          messages.push({
            role: 'tool',
            tool_call_id: `call_${fr.name}_${Date.now()}`, // This is a guess since we don't store IDs in Gemini format. Ideally we should, but for now this might work if the model is stateless enough or lenient.
            // Actually, OpenAI is strict about tool_call_id matching.
            // Since we can't recover the exact ID from Gemini's history (which doesn't store it),
            // we might have issues with complex history.
            // However, for immediate interaction, we just need to ensure the structure is correct.
            // A better approach for history would be to try to correlate, but let's start with this.
            // Note: If the previous message was an assistant message with tool_calls, we should try to match IDs if possible.
            // But here we are iterating linearly.
            name: fr.name,
            content: JSON.stringify(fr.response),
          });
        }
        continue;
      }

      // Handle text content
      let text = '';
      const parts = Array.isArray(c.parts) ? c.parts : [];
      for (const p of parts) {
        if (typeof p?.text === 'string') {
          text += p.text;
        }
      }
      if (text || parts.length === 0) {
        // Allow empty message if it's just a placeholder? No, OpenAI dislikes empty content usually.
        messages.push({ role, content: text });
      }
    }

    // Fix up tool_call_ids in history if possible.
    // We generated random IDs for tool_calls and tool responses.
    // We need them to match.
    // Iterate backwards to find tool responses and match them with preceding tool calls.
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'tool') {
        const toolName = messages[i].name;
        // Search backwards for the assistant message that called this tool
        for (let j = i - 1; j >= 0; j--) {
          if (messages[j].role === 'assistant' && messages[j].tool_calls) {
            const matchingCall = messages[j].tool_calls?.find(
              (tc) => tc.function.name === toolName,
            );
            if (matchingCall) {
              messages[i].tool_call_id = matchingCall.id;
              break;
            }
          }
        }
      }
    }

    return messages;
  }

  private toToolArray(toolsUnion: unknown | undefined): Tool[] | undefined {
    if (!toolsUnion) return undefined;

    // If it's already an array, return it
    if (Array.isArray(toolsUnion)) {
      return toolsUnion as Tool[];
    }

    // If it's a single Tool object, wrap it in an array
    if (
      typeof toolsUnion === 'object' &&
      toolsUnion !== null &&
      'functionDeclarations' in (toolsUnion as Record<string, unknown>)
    ) {
      return [toolsUnion as Tool];
    }

    return undefined;
  }

  private toOpenAITools(tools: Tool[] | undefined): OpenAITool[] | undefined {
    if (!tools || tools.length === 0) return undefined;
    const openAiTools: OpenAITool[] = [];
    for (const tool of tools) {
      if (tool.functionDeclarations) {
        for (const fd of tool.functionDeclarations) {
          openAiTools.push({
            type: 'function',
            function: {
              name: fd.name || '',
              description: fd.description,
              parameters: fd.parameters as Record<string, unknown>,
            },
          });
        }
      }
    }
    return openAiTools.length > 0 ? openAiTools : undefined;
  }

  private toGeminiResponse(
    model: string,
    r: OpenAIChatResponse,
    fullText: string,
  ): GenerateContentResponse {
    const usage: GenerateContentResponseUsageMetadata = {
      promptTokenCount: r.usage?.prompt_tokens,
      candidatesTokenCount: r.usage?.completion_tokens,
      totalTokenCount: r.usage?.total_tokens,
    };

    const choice = r.choices?.[0];
    const message = choice?.message;

    const parts: Part[] = [];
    if (fullText) {
      parts.push({ text: fullText });
    }

    if (message?.tool_calls) {
      for (const tc of message.tool_calls) {
        parts.push({
          functionCall: {
            name: tc.function.name,
            args: JSON.parse(tc.function.arguments),
          },
        });
      }
    }

    return {
      modelVersion: model,
      responseId: r.id,
      candidates: [
        {
          content: { role: 'model', parts },
          finishReason: FinishReason.STOP, // Map OpenAI finish_reason if needed
        },
      ],
      usageMetadata: usage,
    } as GenerateContentResponse;
  }

  async generateContent(
    req: GenerateContentParameters,
    _userPromptId: string,
  ): Promise<GenerateContentResponse> {
    const messages = this.toOpenAIMessages(req);
    const tools = this.toOpenAITools(
      (req as unknown as { tools?: unknown }).tools as Tool[],
    );

    const body: OpenAIChatRequest = {
      model: (process.env['OPENAI_MODEL'] || req.model) as string,
      messages,
      tools,
      stream: false,
      temperature: req.config?.temperature,
      max_tokens: 4096, // Reserve sufficient tokens for output generation
    };

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...this.headers },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(
        `OpenAI API error: ${res.status} ${res.statusText} - ${errText}`,
      );
    }

    const json = (await res.json()) as OpenAIChatResponse;
    const text = json?.choices?.[0]?.message?.content || '';
    return this.toGeminiResponse(req.model, json, text);
  }

  async generateContentStream(
    req: GenerateContentParameters,
    _userPromptId: string,
  ): Promise<AsyncGenerator<GenerateContentResponse>> {
    const logFile = path.join(process.cwd(), 'debug_sse_v2.log');
    const log = (msg: string) => {
      try {
        fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`);
      } catch (_e) {
        void _e;
      }
    };

    log('generateContentStream called');

    const messages = this.toOpenAIMessages(req);
    log(`req.config?.tools value: ${JSON.stringify(req.config?.tools)}`);
    const toolsArray = this.toToolArray(req.config?.tools);
    log(`toolsArray after toToolArray: ${JSON.stringify(toolsArray)}`);
    const tools = this.toOpenAITools(toolsArray);
    log(`tools after toOpenAITools: ${JSON.stringify(tools)}`);

    const body: OpenAIChatRequest = {
      model: (process.env['OPENAI_MODEL'] || req.model) as string,
      messages,
      tools,
      // Support OPENAI_TOOL_CHOICE env var to control tool calling behavior
      // - undefined (default): omit tool_choice, let backend decide
      // - 'none': disable tool calling
      // - 'auto': auto tool calling (requires backend support)
      // - 'required': force tool calling
      ...(process.env['OPENAI_TOOL_CHOICE'] && {
        tool_choice: process.env['OPENAI_TOOL_CHOICE'],
      }),
      stream: true,
      temperature: req.config?.temperature,
      max_tokens: 4096, // Reserve sufficient tokens for output generation
    };

    log(`Request body: ${JSON.stringify(body)}`);

    let res;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.headers },
        body: JSON.stringify(body),
      });
    } catch (e) {
      log(`Fetch error: ${e}`);
      throw e;
    }

    log(`Response status: ${res.status} ${res.statusText}`);

    if (!res.ok) {
      const errText = await res.text();
      log(`Error body: ${errText}`);
      throw new Error(
        `OpenAI API error: ${res.status} ${res.statusText} - ${errText}`,
      );
    }

    if (!res.body) {
      log('Response body is null');
      throw new Error('Response body is null');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    return (async function* () {
      let buffer = '';
      const pendingToolCalls = new Map<
        number,
        {
          id: string;
          name: string;
          arguments: string;
          provider_specific_fields?: unknown;
        }
      >();

      // Helper generator to process a single line
      async function* processLine(
        line: string,
      ): AsyncGenerator<GenerateContentResponse> {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) return;

        const dataStr = trimmed.slice(6);
        if (dataStr === '[DONE]') {
          log('Stream DONE signal received');
          return;
        }

        try {
          const json = JSON.parse(dataStr);
          log(`SSE message: ${JSON.stringify(json)}`);

          const choice = json.choices?.[0];
          if (!choice) {
            log('No choice in SSE message');
            return;
          }

          const delta = choice.delta;
          const finishReason = choice.finish_reason;

          // Track if we yield anything for this message
          let yieldedContent = false;

          if (delta?.content) {
            log(`Yielding text content: "${delta.content}"`);
            yield {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ text: delta.content }],
                  },
                },
              ],
            } as GenerateContentResponse;
            yieldedContent = true;
          }

          if (delta?.tool_calls) {
            log(
              `Received tool call delta: ${JSON.stringify(delta.tool_calls)}`,
            );
            for (const tc of delta.tool_calls) {
              const index = tc.index;
              let current = pendingToolCalls.get(index);
              if (!current) {
                current = { id: '', name: '', arguments: '' };
                pendingToolCalls.set(index, current);
              }

              if (tc.id) current.id += tc.id;
              if (tc.function?.name) current.name += tc.function.name;
              if (tc.function?.arguments)
                current.arguments += tc.function.arguments;
              if (tc.provider_specific_fields) {
                current.provider_specific_fields = tc.provider_specific_fields;
              }
            }
          }

          if (finishReason) {
            log(`Finish reason received: ${finishReason}`);
            if (pendingToolCalls.size > 0) {
              log('Flushing pending tool calls due to finish_reason');
              yield* flushToolCalls();
              yieldedContent = true;
            }
          }

          if (!yieldedContent && (delta || finishReason)) {
            log(
              `SSE message processed but nothing yielded (delta: ${JSON.stringify(delta)}, finishReason: ${finishReason})`,
            );
          }
        } catch (e) {
          log(`Error parsing SSE JSON: ${e}`);
          console.error('Error parsing SSE JSON:', e);
        }
      }

      function* flushToolCalls(): Generator<GenerateContentResponse> {
        const parts: Part[] = [];
        const functionCalls: FunctionCall[] = [];
        for (const toolCall of pendingToolCalls.values()) {
          try {
            log(`Yielding tool call: ${toolCall.name}`);
            const fc: FunctionCall = {
              name: toolCall.name,
              args: JSON.parse(toolCall.arguments),
            };
            if (toolCall.provider_specific_fields) {
              (
                fc as unknown as { provider_specific_fields?: unknown }
              ).provider_specific_fields = toolCall.provider_specific_fields;
            }
            parts.push({
              functionCall: fc,
            });
            functionCalls.push(fc);
          } catch (_e) {
            log(`Failed to parse tool arguments: ${toolCall.arguments}`);
            console.error(
              'Failed to parse tool arguments:',
              toolCall.arguments,
            );
          }
        }
        if (parts.length > 0) {
          yield {
            candidates: [
              {
                content: {
                  role: 'model',
                  parts,
                },
                finishReason: FinishReason.STOP,
              },
            ],
            functionCalls,
          } as GenerateContentResponse;
        }
        pendingToolCalls.clear();
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          log(`Received chunk of length: ${value.length}`);
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex;
          while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newlineIndex);
            buffer = buffer.slice(newlineIndex + 1);
            yield* processLine(line);
          }
        }

        // Flush decoder
        buffer += decoder.decode();
        if (buffer.length > 0) {
          // Process any remaining data in the buffer
          const lines = buffer.split('\n');
          for (const line of lines) {
            if (line.trim()) yield* processLine(line);
          }
        }

        // Final flush of tool calls if any remain (e.g. stream ended without finish_reason)
        if (pendingToolCalls.size > 0) {
          log('Flushing pending tool calls at stream end');
          yield* flushToolCalls();
        }
      } catch (e) {
        log(`Stream processing error: ${e}`);
        throw e;
      } finally {
        log('Stream ended');
        reader.releaseLock();
      }
    })();
  }

  async countTokens(req: CountTokensParameters): Promise<CountTokensResponse> {
    const text = JSON.stringify(req);
    const est = Math.ceil(text.length / 4);
    return { totalTokens: est } as CountTokensResponse;
  }

  async embedContent(
    _req: EmbedContentParameters,
  ): Promise<EmbedContentResponse> {
    throw new Error('Not supported');
  }
}
