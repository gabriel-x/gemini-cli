/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { OpenAICompatibleContentGenerator } from './openaiCompatibleGenerator.js';
import type { GenerateContentParameters } from '@google/genai';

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

    expect(result.candidates?.[0]?.content?.parts?.[0]?.functionCall).toEqual({
      name: 'readFile',
      args: { path: 'test.txt' },
    });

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
          role: 'function', // Gemini uses 'function' role or parts with functionResponse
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
    ).toEqual({
      name: 'readFile',
      args: { path: 'test.txt' },
    });
  });
});
