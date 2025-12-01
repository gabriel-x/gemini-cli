/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// import { Part, FunctionCall, FunctionResponse } from '@google/genai';

interface ToolCall {
  id: string;
  type: string;
  function: {
    name: string;
    arguments: string;
  };
}

// Mock types to avoid importing everything
type OpenAIMessage = {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content?: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
};

interface FunctionCall {
  name?: string;
  args?: Record<string, unknown>;
  _toolCallId?: string;
}

interface FunctionResponse {
  name?: string;
  response?: Record<string, unknown>;
}

interface Part {
  functionCall?: FunctionCall;
  functionResponse?: FunctionResponse;
}

interface Content {
  role: string;
  parts?: Part[];
}

// Copy of the relevant logic from OpenAICompatibleContentGenerator
function toOpenAIMessages(contents: Content[]): OpenAIMessage[] {
  const messages: OpenAIMessage[] = [];

  for (const c of contents) {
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
          const storedId = fc._toolCallId;
          const id =
            storedId || `call_${fc.name}_${Date.now()}_${Math.random()}`; // Added random to ensure uniqueness if not stored
          return {
            id,
            type: 'function',
            function: {
              name: fc.name || 'unknown',
              arguments: JSON.stringify(fc.args),
            },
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
          tool_call_id: `call_${fr.name}_${Date.now()}`, // This will be overwritten
          name: fr.name,
          content: JSON.stringify(fr.response),
        });
      }
      continue;
    }

    // Handle text content (simplified)
    messages.push({ role, content: 'text' });
  }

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

// Test Case
const toolCallId1 = 'call_read_file_1';
const toolCallId2 = 'call_read_file_2';

const contents = [
  {
    role: 'model',
    parts: [
      {
        functionCall: {
          name: 'read_file',
          args: { path: 'file1.txt' },
          _toolCallId: toolCallId1, // Simulate stored ID
        },
      },
      {
        functionCall: {
          name: 'read_file',
          args: { path: 'file2.txt' },
          _toolCallId: toolCallId2, // Simulate stored ID
        },
      },
    ],
  },
  {
    role: 'function', // Gemini uses 'function' role for responses usually, or 'user' with functionResponse parts
    parts: [
      {
        functionResponse: {
          name: 'read_file',
          response: { content: 'content of file 1' },
        },
      },
      {
        functionResponse: {
          name: 'read_file',
          response: { content: 'content of file 2' },
        },
      },
    ],
  },
];

const result = toOpenAIMessages(contents);

console.log(JSON.stringify(result, null, 2));

// specific check
const toolMessages = result.filter((m) => m.role === 'tool');
const ids = toolMessages.map((m) => m.tool_call_id);
console.log('Tool Call IDs:', ids);

if (ids[0] === ids[1]) {
  console.log('FAIL: Duplicate tool_call_ids found!');
} else {
  console.log('PASS: Unique tool_call_ids found.');
}
