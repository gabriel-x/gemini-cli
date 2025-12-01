/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { OpenAICompatibleContentGenerator } from './openaiCompatibleGenerator.js';
import type {
  GenerateContentParameters,
  Part,
  FunctionCall,
  Content,
} from '@google/genai';

interface PartWithThoughtSignature extends Part {
  thought_signature?: unknown;
}

interface FunctionCallWithProviderFields extends FunctionCall {
  provider_specific_fields?: unknown;
}

describe('OpenAICompatibleContentGenerator', () => {
  let generator: OpenAICompatibleContentGenerator;
  const baseUrl = 'https://api.openai.com/v1';
  const headers = { Authorization: 'Bearer test-key' };
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    generator = new OpenAICompatibleContentGenerator(baseUrl, headers);
    mockFetch = vi.fn();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('should generate text content correctly', async () => {
    const mockResponse = {
      id: 'chatcmpl-123',
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Hello world',
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
      },
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
    };

    const result = await generator.generateContent(req, 'test-id');

    expect(result.candidates?.[0]?.content?.parts?.[0]?.text).toBe(
      'Hello world',
    );
    expect(mockFetch).toHaveBeenCalledWith(
      `${baseUrl}/chat/completions`,
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(
          '"messages":[{"role":"user","content":"Hi"}]',
        ),
      }),
    );
  });

  it('should handle tool calls from OpenAI', async () => {
    const mockResponse = {
      id: 'chatcmpl-123',
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_abc123',
                type: 'function',
                function: {
                  name: 'readFile',
                  arguments: '{"path":"test.txt"}',
                },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Read test.txt' }] }],
      tools: [
        {
          functionDeclarations: [
            {
              name: 'readFile',
              description: 'Read a file',
              parameters: {
                type: 'object',
                properties: { path: { type: 'string' } },
              },
            },
          ],
        },
      ],
    } as GenerateContentParameters & { tools: unknown };

    const result = await generator.generateContent(req, 'test-id');

    expect(result.candidates?.[0]?.content?.parts?.[0]?.functionCall).toEqual(
      expect.objectContaining({
        name: 'readFile',
        args: { path: 'test.txt' },
      }),
    );

    // Verify tools were sent in request
    expect(mockFetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: expect.stringContaining(
          '"tools":[{"type":"function","function":{"name":"readFile"',
        ),
      }),
    );
  });

  it('should handle tool responses (history) correctly', async () => {
    // Mock a response for the follow-up
    const mockResponse = {
      choices: [
        { message: { role: 'assistant', content: 'File content is here' } },
      ],
    };
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [
        { role: 'user', parts: [{ text: 'Read test.txt' }] },
        {
          role: 'model',
          parts: [
            { functionCall: { name: 'readFile', args: { path: 'test.txt' } } },
          ],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'readFile',
                response: { content: 'Hello' },
              },
            },
          ],
        },
      ],
    };

    await generator.generateContent(req, 'test-id');

    const fetchCall = mockFetch.mock.calls[0];
    const body = JSON.parse(fetchCall[1].body);
    const messages = body.messages;

    expect(messages).toHaveLength(3);
    expect(messages[0].role).toBe('user');
    expect(messages[1].role).toBe('assistant');
    expect(messages[1].tool_calls).toBeDefined();
    expect(messages[1].tool_calls[0].function.name).toBe('readFile');

    expect(messages[2].role).toBe('tool');
    expect(messages[2].name).toBe('readFile');
    expect(messages[2].content).toBe('{"content":"Hello"}');
    // Check if IDs match
    expect(messages[2].tool_call_id).toBe(messages[1].tool_calls[0].id);
  });

  it('should stream text content correctly', async () => {
    const streamData = [
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
      'data: [DONE]\n\n',
    ];

    const mockStream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        streamData.forEach((chunk) =>
          controller.enqueue(encoder.encode(chunk)),
        );
        controller.close();
      },
    });

    mockFetch.mockResolvedValue({
      ok: true,
      body: mockStream,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
    };

    const generatorIter = await generator.generateContentStream(req, 'test-id');
    const chunks = [];
    for await (const chunk of generatorIter) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(2);
    expect(chunks[0].candidates?.[0]?.content?.parts?.[0]?.text).toBe('Hello');
    expect(chunks[1].candidates?.[0]?.content?.parts?.[0]?.text).toBe(' world');
  });

  it('should stream tool calls correctly', async () => {
    const streamData = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_123","function":{"name":"readFile","arguments":""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"path\\":\\"test"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":".txt\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ];

    const mockStream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        streamData.forEach((chunk) =>
          controller.enqueue(encoder.encode(chunk)),
        );
        controller.close();
      },
    });

    mockFetch.mockResolvedValue({
      ok: true,
      body: mockStream,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Read test.txt' }] }],
    };

    const generatorIter = await generator.generateContentStream(req, 'test-id');
    const chunks = [];
    for await (const chunk of generatorIter) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(1);
    expect(
      chunks[0].candidates?.[0]?.content?.parts?.[0]?.functionCall,
    ).toEqual(
      expect.objectContaining({
        name: 'readFile',
        args: { path: 'test.txt' },
      }),
    );
  });

  it('should preserve thought_signature in function call history', async () => {
    // 1. Mock response with extra_content
    const mockResponse = {
      choices: [
        {
          message: {
            role: 'assistant',
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'fn', arguments: '{}' },
                extra_content: { google: { thought_signature: 'sig1' } },
              },
            ],
          },
        },
      ],
    };
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    });

    const req1: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Call fn' }] }],
    };
    const res1 = await generator.generateContent(req1, 'id1');
    const fc = res1.candidates?.[0]?.content?.parts?.[0]?.functionCall;
    expect(fc).toBeDefined();
    expect(
      (fc as FunctionCallWithProviderFields).provider_specific_fields,
    ).toEqual({
      google: { thought_signature: 'sig1' },
    });

    // 2. Send it back
    const req2: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [
        { role: 'user', parts: [{ text: 'Call fn' }] },
        {
          role: 'model',
          parts: [{ functionCall: fc }],
        },
        {
          role: 'user',
          parts: [{ functionResponse: { name: 'fn', response: {} } }],
        },
      ],
    };
    // Mock next response
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { role: 'assistant', content: 'Done' } }],
      }),
    });

    await generator.generateContent(req2, 'id2');

    const fetchCall = mockFetch.mock.calls[1]; // Second call
    const body = JSON.parse(fetchCall[1].body);
    const messages = body.messages;
    expect(messages[1].tool_calls[0].extra_content).toEqual({
      google: { thought_signature: 'sig1' },
    });
  });

  it('should preserve thought_signature in text response history', async () => {
    // 1. Mock response with extra_content in text
    const mockResponse = {
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Thinking...',
            extra_content: { google: { thought_signature: 'sig_text' } },
          },
        },
      ],
    };
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    });

    const req1: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Think' }] }],
    };
    const res1 = await generator.generateContent(req1, 'id1');
    const part = res1.candidates?.[0]?.content?.parts?.[0];
    expect((part as PartWithThoughtSignature).thought_signature).toEqual({
      google: { thought_signature: 'sig_text' },
    });

    // 2. Send it back
    const req2: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [
        { role: 'user', parts: [{ text: 'Think' }] },
        {
          role: 'model',
          parts: [part!],
        },
        { role: 'user', parts: [{ text: 'Next' }] },
      ],
    };
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { role: 'assistant', content: 'Done' } }],
      }),
    });

    await generator.generateContent(req2, 'id2');
    const fetchCall = mockFetch.mock.calls[1];
    const body = JSON.parse(fetchCall[1].body);
    const messages = body.messages;
    expect(messages[1].extra_content).toEqual({
      google: { thought_signature: 'sig_text' },
    });
  });

  it('should handle streaming thought_signature', async () => {
    const streamData = [
      'data: {"choices":[{"delta":{"content":"Thinking..."}}]}\n\n',
      'data: {"choices":[{"delta":{"extra_content":{"google":{"thought_signature":"stream_sig"}}}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ];

    const mockStream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        streamData.forEach((chunk) =>
          controller.enqueue(encoder.encode(chunk)),
        );
        controller.close();
      },
    });

    mockFetch.mockResolvedValue({
      ok: true,
      body: mockStream,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
    };

    const generatorIter = await generator.generateContentStream(req, 'test-id');
    const chunks = [];
    for await (const chunk of generatorIter) {
      chunks.push(chunk);
    }

    // Expect signature to be attached to the final chunk or a separate one
    // In our implementation, we attach it to the next text chunk or yield it at the end if no text.
    // Here, extra_content comes after text.
    // The implementation yields text immediately.
    // Then receives extra_content.
    // Then finish_reason.
    // It should yield the extra_content at finish.

    expect(chunks.length).toBeGreaterThanOrEqual(1);
    const lastChunk = chunks[chunks.length - 1];
    expect(
      (
        lastChunk.candidates?.[0]?.content
          ?.parts?.[0] as PartWithThoughtSignature
      ).thought_signature,
    ).toEqual({
      google: { thought_signature: 'stream_sig' },
    });
  });
  it('should handle parallel tool calls with same name correctly', async () => {
    // Mock response for the follow-up
    const mockResponse = {
      choices: [{ message: { role: 'assistant', content: 'Done' } }],
    };
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    });

    const req: GenerateContentParameters = {
      model: 'gpt-4',
      contents: [
        { role: 'user', parts: [{ text: 'Read file1 and file2' }] } as Content,
        {
          role: 'model',
          parts: [
            {
              functionCall: {
                name: 'readFile',
                args: { path: 'file1.txt' },
                // Simulate stored IDs from previous turn
                // @ts-expect-error - _toolCallId is not in the type definition but used internally
                _toolCallId: 'call_1',
              },
            },
            {
              functionCall: {
                name: 'readFile',
                args: { path: 'file2.txt' },
                // @ts-expect-error - _toolCallId is not in the type definition but used internally
                _toolCallId: 'call_2',
              },
            },
          ],
        } as Content,
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'readFile',
                response: { content: 'content1' },
              },
            },
            {
              functionResponse: {
                name: 'readFile',
                response: { content: 'content2' },
              },
            },
          ],
        } as Content,
      ],
    };

    await generator.generateContent(req, 'test-id');

    const fetchCall = mockFetch.mock.calls[0];
    const body = JSON.parse(fetchCall[1].body);
    const messages = body.messages;

    expect(messages).toHaveLength(4); // User, Assistant (with 2 calls), Tool1, Tool2

    const assistantMsg = messages[1];
    const toolMsg1 = messages[2];
    const toolMsg2 = messages[3];

    expect(assistantMsg.role).toBe('assistant');
    expect(assistantMsg.tool_calls).toHaveLength(2);
    expect(assistantMsg.tool_calls[0].id).toBe('call_1');
    expect(assistantMsg.tool_calls[1].id).toBe('call_2');

    expect(toolMsg1.role).toBe('tool');
    expect(toolMsg1.tool_call_id).toBe('call_1'); // Should match first call

    expect(toolMsg2.role).toBe('tool');
    expect(toolMsg2.tool_call_id).toBe('call_2'); // Should match second call

    // Verify IDs are unique
    expect(toolMsg1.tool_call_id).not.toBe(toolMsg2.tool_call_id);
  });
});
