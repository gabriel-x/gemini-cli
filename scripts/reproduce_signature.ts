/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GenerateContentParameters } from '../packages/core/node_modules/@google/genai/dist/index.js';
import * as dotenv from 'dotenv';
import * as path from 'node:path';

const envPath = path.resolve(process.cwd(), '.env');
console.log('Loading .env from:', envPath);
const result = dotenv.config({ path: envPath });

if (result.error) {
  console.error('Error loading .env:', result.error);
}

console.log('OPENAI_BASE_URL:', process.env.OPENAI_BASE_URL);

async function main() {
  const baseUrl = process.env.OPENAI_BASE_URL;
  const apiKey = process.env.OPENAI_API_KEY;
  const headers = {
    Authorization: `Bearer ${apiKey}`,
  };

  if (!baseUrl) {
    console.error('OPENAI_BASE_URL is missing');
    return;
  }

  const generator = new OpenAICompatibleContentGenerator(baseUrl, headers);

  const req = {
    model: 'gemini-3-pro-preview',
    contents: [
      {
        role: 'user',
        parts: [{ text: 'List files in the current directory' }],
      },
    ],
    tools: [
      {
        functionDeclarations: [
          {
            name: 'list_files',
            description: 'List files',
            parameters: {
              type: 'object',
              properties: { dir: { type: 'string' } },
            },
          },
        ],
      },
    ],
    config: {
      temperature: 0,
    },
  };

  console.log('Sending request...');
  try {
    const stream = await generator.generateContentStream(
      req as GenerateContentParameters,
      'test-id',
    );
    for await (const chunk of stream) {
      console.log('Chunk:', JSON.stringify(chunk, null, 2));
    }
  } catch (e) {
    console.error('Error:', e);
  }
}

main();
