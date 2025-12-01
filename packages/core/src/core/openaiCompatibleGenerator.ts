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
  FunctionCall,
} from '@google/genai';
import { FinishReason } from '@google/genai';

import type { ContentGenerator } from './contentGenerator.js';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Extend Part to include thought_signature if not already present
type ExtendedPart = Part & { thought_signature?: unknown };

type OpenAIMessage = {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content?: string | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
  name?: string;
  extra_content?: unknown; // For text thought signatures
};

type OpenAIToolCall = {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
  extra_content?: unknown; // For function thought signatures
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
      extra_content?: unknown;
    };
    finish_reason?: string;
    extra_content?: unknown; // Sometimes at choice level
  }>;
  usage?: OpenAIUsage;
};

export class OpenAICompatibleContentGenerator implements ContentGenerator {
  constructor(
    private readonly baseUrl: string,
    private readonly headers: Record<string, string>,
  ) {}

  /**
   * Generates a dummy thought signature for backend compatibility.
   * Used when the backend doesn't send extra_content but requires it in requests.
   * Uses official documented dummy value.
   */
  private static generateDummySignature(
    _toolCallId: string,
    _functionName: string,
  ): unknown {
    return {
      google: {
        thought_signature: 'skip_thought_signature_validator',
      },
    };
  }

  private toOpenAIMessages(req: GenerateContentParameters): OpenAIMessage[] {
    const messages: OpenAIMessage[] = [];
    const sys = req.config?.systemInstruction;
    if (sys && typeof sys === 'string' && sys.trim()) {
      messages.push({ role: 'system', content: sys });
    } else if (sys && typeof sys === 'object') {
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
          tool_calls: functionCalls.map((fc) => {
            // Try to recover the original tool call ID from metadata
            const storedId = (fc as unknown as { _toolCallId?: string })
              ._toolCallId;
            const id = storedId || `call_${fc.name}_${Date.now()}`;
            return {
              id,
              type: 'function',
              function: {
                name: fc.name || 'unknown',
                arguments: JSON.stringify(fc.args),
              },
              extra_content: (
                fc as unknown as { provider_specific_fields?: unknown }
              ).provider_specific_fields,
            };
          }),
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
            tool_call_id: `call_${fr.name}_${Date.now()}`,
            name: fr.name,
            content: JSON.stringify(fr.response),
          });
        }
        continue;
      }

      // Handle text content
      let text = '';
      let extraContent: unknown | undefined;
      const parts = Array.isArray(c.parts) ? c.parts : [];
      for (const p of parts) {
        if (typeof p?.text === 'string') {
          text += p.text;
        }
        // Check for thought_signature in Part
        if ((p as ExtendedPart).thought_signature) {
          extraContent = (p as ExtendedPart).thought_signature;
        }
      }
      if (text || parts.length === 0 || extraContent) {
        const msg: OpenAIMessage = { role, content: text };
        if (extraContent) {
          msg.extra_content = extraContent;
        }
        messages.push(msg);
      }
    }

    // Fix up tool_call_ids in history if possible.
    // Fix up tool_call_ids in history if possible.
    // We need to track which tool calls have been "claimed" to avoid duplicates.
    // Since we iterate backwards, we should match the *last* available tool call for a given name.

    // Map of Assistant Message Index -> Set of used tool_call_ids
    const usedToolCallIds = new Map<number, Set<string>>();

    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'tool') {
        const toolName = messages[i].name;
        for (let j = i - 1; j >= 0; j--) {
          if (messages[j].role === 'assistant' && messages[j].tool_calls) {
            // Get the set of used IDs for this assistant message
            if (!usedToolCallIds.has(j)) {
              usedToolCallIds.set(j, new Set());
            }
            const usedIds = usedToolCallIds.get(j)!;

            // Find all matching calls
            const matchingCalls = messages[j].tool_calls?.filter(
              (tc) => tc.function.name === toolName,
            );

            if (matchingCalls && matchingCalls.length > 0) {
              // Find the last one that hasn't been used yet
              // We iterate backwards through matchingCalls to align with the backwards iteration of messages
              // (assuming responses are in same order as calls: Call1, Call2 -> Resp1, Resp2.
              //  We see Resp2 first. We should pick Call2.)
              let selectedCall = null;
              for (let k = matchingCalls.length - 1; k >= 0; k--) {
                if (!usedIds.has(matchingCalls[k].id)) {
                  selectedCall = matchingCalls[k];
                  break;
                }
              }

              if (selectedCall) {
                messages[i].tool_call_id = selectedCall.id;
                usedIds.add(selectedCall.id);
                break; // Found the match for this tool response
              }
            }
          }
        }
      }
    }

    return messages;
  }

  private toToolArray(toolsUnion: unknown | undefined): Tool[] | undefined {
    if (!toolsUnion) return undefined;
    if (Array.isArray(toolsUnion)) {
      return toolsUnion as Tool[];
    }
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

    // Handle text thought signature
    const textExtraContent = message?.extra_content || choice?.extra_content;
    if (textExtraContent) {
      // If we already have a text part, attach it there, otherwise create one
      if (parts.length > 0 && parts[0].text !== undefined) {
        (parts[0] as ExtendedPart).thought_signature = textExtraContent;
      } else {
        parts.push({
          text: '',
          thought_signature: textExtraContent,
        } as ExtendedPart);
      }
    }

    if (message?.tool_calls) {
      for (const tc of message.tool_calls) {
        const fc: FunctionCall = {
          name: tc.function.name,
          args: JSON.parse(tc.function.arguments),
        };
        // Store the tool call ID for reuse in history
        (fc as unknown as { _toolCallId?: string })._toolCallId = tc.id;
        // Use provided extra_content or generate dummy signature as workaround
        const signature =
          tc.extra_content ||
          OpenAICompatibleContentGenerator.generateDummySignature(
            tc.id,
            tc.function.name,
          );
        (
          fc as unknown as { provider_specific_fields?: unknown }
        ).provider_specific_fields = signature;
        parts.push({
          functionCall: fc,
        });
      }
    }

    return {
      modelVersion: model,
      responseId: r.id,
      candidates: [
        {
          content: { role: 'model', parts },
          finishReason: FinishReason.STOP,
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
      max_tokens: 4096,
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
    const toolsArray = this.toToolArray(req.config?.tools);
    const tools = this.toOpenAITools(toolsArray);

    const body: OpenAIChatRequest = {
      model: (process.env['OPENAI_MODEL'] || req.model) as string,
      messages,
      tools,
      ...(process.env['OPENAI_TOOL_CHOICE'] && {
        tool_choice: process.env['OPENAI_TOOL_CHOICE'],
      }),
      stream: true,
      temperature: req.config?.temperature,
      max_tokens: 4096,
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
          extra_content?: unknown;
        }
      >();
      let pendingTextExtraContent: unknown | undefined;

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
          const choiceExtraContent = choice.extra_content; // Sometimes here

          // Track if we yield anything for this message
          let yieldedContent = false;

          // Handle text extra content (thought signature)
          if (delta?.extra_content) {
            pendingTextExtraContent = delta.extra_content;
          }
          if (choiceExtraContent) {
            pendingTextExtraContent = choiceExtraContent;
          }

          if (delta?.content) {
            log(`Yielding text content: "${delta.content}"`);
            const part: ExtendedPart = { text: delta.content };
            // If we have pending extra content, attach it to this chunk or yield it separately?
            // Usually thought signature comes at the end or beginning.
            // If we attach it to every chunk it might be redundant but safe.
            // Better: if we have it, attach it.
            if (pendingTextExtraContent) {
              part.thought_signature = pendingTextExtraContent;
              // Don't clear it, as we might want to ensure it persists if there are multiple chunks?
              // Actually, if it's a stream, we probably only need to send it once or on the final chunk.
              // But since we don't know which is final until finishReason, let's attach it if present.
            }
            yield {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [part],
                  },
                },
              ],
            } as GenerateContentResponse;
            yieldedContent = true;
          } else if (
            pendingTextExtraContent &&
            !delta?.tool_calls &&
            finishReason
          ) {
            // If we have extra content but no text content in this chunk, and it's finishing, yield it.
            log(`Yielding standalone thought signature`);
            yield {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [
                      {
                        text: '',
                        thought_signature: pendingTextExtraContent,
                      } as ExtendedPart,
                    ],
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
              // Always set extra_content, use provided or generate dummy
              if (tc.extra_content) {
                current.extra_content = tc.extra_content;
              } else if (current.id && current.name) {
                // Generate dummy signature when streaming completes and we have full ID/name
                current.extra_content =
                  OpenAICompatibleContentGenerator.generateDummySignature(
                    current.id,
                    current.name,
                  );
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
            // Store the tool call ID for reuse in history
            (fc as unknown as { _toolCallId?: string })._toolCallId =
              toolCall.id;
            if (toolCall.extra_content) {
              (
                fc as unknown as { provider_specific_fields?: unknown }
              ).provider_specific_fields = toolCall.extra_content;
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
