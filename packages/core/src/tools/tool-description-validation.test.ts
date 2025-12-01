/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { ReadFileTool } from './read-file.js';
import { WriteFileTool } from './write-file.js';
import { GlobTool } from './glob.js';
import { LSTool } from './ls.js';
import { RipGrepTool } from './ripGrep.js';
import { WebSearchTool } from './web-search.js';
import { WebFetchTool } from './web-fetch.js';
import { ReadManyFilesTool } from './read-many-files.js';
import { WriteTodosTool } from './write-todos.js';
import type { BaseDeclarativeTool, ToolResult } from './tools.js';
import type { Config } from '../config/config.js';
import { FileDiscoveryService } from '../services/fileDiscoveryService.js';
import { createMockWorkspaceContext } from '../test-utils/mockWorkspaceContext.js';

interface ParamSchema {
  required?: string[];
  properties?: Record<string, unknown>;
}

describe('Tool Description Validation', () => {
  // Mock config similar to glob.test.ts
  const tempDir = '.';
  const mockConfig = {
    getFileService: () => new FileDiscoveryService(tempDir),
    getFileFilteringOptions: () => ({
      respectGitIgnore: true,
      respectGeminiIgnore: true,
    }),
    getTargetDir: () => tempDir,
    getWorkspaceContext: () => createMockWorkspaceContext(tempDir),
    getFileExclusions: () => ({
      getGlobExcludes: () => [],
      getReadManyFilesExcludes: () => [],
    }),
  } as unknown as Config;

  const tools: Array<{
    name: string;
    tool: BaseDeclarativeTool<object, ToolResult>;
  }> = [
    { name: 'ReadFileTool', tool: new ReadFileTool(mockConfig) },
    { name: 'WriteFileTool', tool: new WriteFileTool(mockConfig) },
    { name: 'GlobTool', tool: new GlobTool(mockConfig) },
    { name: 'LSTool', tool: new LSTool(mockConfig) },
    { name: 'RipGrepTool', tool: new RipGrepTool(mockConfig) },
    { name: 'WebSearchTool', tool: new WebSearchTool(mockConfig) },
    { name: 'WebFetchTool', tool: new WebFetchTool(mockConfig) },
    { name: 'ReadManyFilesTool', tool: new ReadManyFilesTool(mockConfig) },
    { name: 'WriteTodosTool', tool: new WriteTodosTool() },
  ];

  describe('Structured Description Format', () => {
    tools.forEach(({ name, tool }) => {
      it(`${name} should have "When to use" section`, () => {
        expect(tool.description).toContain('## When to use');
      });

      it(`${name} should have "When NOT to use" section`, () => {
        expect(tool.description).toContain('## When NOT to use');
      });

      it(`${name} should have "Usage Rules" section`, () => {
        expect(tool.description).toContain('## Usage Rules');
      });

      it(`${name} should have "Example (JSON)" section`, () => {
        expect(tool.description).toContain('## Example (JSON)');
      });
    });
  });

  describe('Parameter Documentation', () => {
    tools.forEach(({ name, tool }) => {
      it(`${name} should document REQUIRED parameters in Usage Rules`, () => {
        const schema = tool.schema.parametersJsonSchema as ParamSchema;
        const requiredParams = schema.required || [];

        if (requiredParams.length > 0) {
          // Check that the description mentions required parameters
          const description = tool.description.toLowerCase();
          expect(description).toContain('required');

          // Check each required param is documented
          requiredParams.forEach((param: string) => {
            const paramString = `\`${param}\``;
            expect(tool.description).toContain(paramString);
          });
        }
      });

      it(`${name} should document OPTIONAL parameters if any exist`, () => {
        const schema = tool.schema.parametersJsonSchema as ParamSchema;
        const allParams = Object.keys(schema.properties || {});
        const requiredParams = schema.required || [];
        const optionalParams = allParams.filter(
          (p: string) => !requiredParams.includes(p),
        );

        if (optionalParams.length > 0) {
          // Check that the description mentions optional parameters
          const description = tool.description.toLowerCase();
          expect(description).toContain('optional');
        }
      });
    });
  });

  describe('Parameter Count Accuracy', () => {
    tools.forEach(({ name, tool }) => {
      it(`${name} should accurately reflect parameter count in description`, () => {
        const schema = tool.schema.parametersJsonSchema as ParamSchema;
        const allParams = Object.keys(schema.properties || {});
        const requiredParams = schema.required || [];
        const optionalParams = allParams.filter(
          (p: string) => !requiredParams.includes(p),
        );

        // The description should mention the number of required params
        if (requiredParams.length > 0) {
          // This is a soft check - not all tools will have this exact format
          // but it's good practice
          if (tool.description.includes('parameters')) {
            // At minimum, each required param should be mentioned
            requiredParams.forEach((param: string) => {
              expect(tool.description).toContain(`\`${param}\``);
            });
          }
        }

        // Optional params should be clearly marked
        if (
          optionalParams.length > 0 &&
          tool.description.includes('OPTIONAL')
        ) {
          // At least some optional params should be documented
          const hasOptionalDocs = optionalParams.some((param: string) =>
            tool.description.includes(`\`${param}\``),
          );
          expect(hasOptionalDocs).toBe(true);
        }
      });
    });
  });

  describe('Example Validity', () => {
    tools.forEach(({ name, tool }) => {
      it(`${name} should have valid JSON examples`, () => {
        const description = tool.description;
        const exampleSection = description.split('## Example (JSON)')[1];

        if (exampleSection) {
          // Extract JSON blocks from the example section
          const jsonMatches = exampleSection.match(/\{[\s\S]*?\}/g);

          if (jsonMatches) {
            jsonMatches.forEach((jsonString, index) => {
              // Try to parse each JSON example
              expect(() => {
                JSON.parse(jsonString);
              }).not.toThrow(`Example ${index + 1} should be valid JSON`);
            });
          }
        }
      });

      it(`${name} example should include required parameters`, () => {
        const schema = tool.schema.parametersJsonSchema as ParamSchema;
        const requiredParams = schema.required || [];
        const description = tool.description;
        const exampleSection = description.split('## Example (JSON)')[1];

        if (exampleSection && requiredParams.length > 0) {
          requiredParams.forEach((param: string) => {
            expect(exampleSection).toContain(`"${param}"`);
          });
        }
      });
    });
  });
});
