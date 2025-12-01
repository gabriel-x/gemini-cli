/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ToolInvocation } from './tools.js';
import {
  BaseDeclarativeTool,
  BaseToolInvocation,
  Kind,
  type Todo,
  type ToolResult,
} from './tools.js';
import type { MessageBus } from '../confirmation-bus/message-bus.js';
import { WRITE_TODOS_TOOL_NAME } from './tool-names.js';

const TODO_STATUSES = [
  'pending',
  'in_progress',
  'completed',
  'cancelled',
] as const;

// Inspired by langchain/deepagents.
export const WRITE_TODOS_DESCRIPTION = `This tool allows you to manage a list of subtasks (todos) for a complex user request.
Use this tool when a request requires multiple distinct steps to complete. It helps you track progress, organize your thoughts, and communicate the plan to the user.

## When to use
- For complex requests requiring > 1 step (e.g., "Create a React app with these 5 features").
- To update the status of tasks as you progress (pending -> in_progress -> completed).
- To add new tasks as you discover them.

## When NOT to use
- For simple, single-turn requests (e.g., "What is the capital of France?").
- For tight loops of "test -> fix -> test" where you don't need to track high-level progress.

## Usage Rules
- **ALWAYS** call this tool with a JSON object containing a \`todos\` (REQUIRED) property.
- The \`todos\` property **MUST** be an **ARRAY** of objects.
- Each object in the array must have:
  - \`description\`: A string describing the task.
  - \`status\`: One of "pending", "in_progress", "completed", "cancelled".
- You must provide the **COMPLETE** list of todos every time you call this tool. The new list replaces the old one.

## Example (JSON)
{
  "todos": [
    { "description": "Initialize new project", "status": "completed" },
    { "description": "Add login component", "status": "in_progress" },
    { "description": "Write tests", "status": "pending" }
  ]
}
`;

export interface WriteTodosToolParams {
  /**
   * The full list of todos. This will overwrite any existing list.
   */
  todos: Todo[];
}

class WriteTodosToolInvocation extends BaseToolInvocation<
  WriteTodosToolParams,
  ToolResult
> {
  constructor(
    params: WriteTodosToolParams,
    messageBus?: MessageBus,
    _toolName?: string,
    _toolDisplayName?: string,
  ) {
    super(params, messageBus, _toolName, _toolDisplayName);
  }

  getDescription(): string {
    const count = this.params.todos?.length ?? 0;
    if (count === 0) {
      return 'Cleared todo list';
    }
    return `Set ${count} todo(s)`;
  }

  async execute(
    _signal: AbortSignal,
    _updateOutput?: (output: string) => void,
  ): Promise<ToolResult> {
    const todos = this.params.todos ?? [];
    const todoListString = todos
      .map(
        (todo, index) => `${index + 1}. [${todo.status}] ${todo.description}`,
      )
      .join('\n');

    const llmContent =
      todos.length > 0
        ? `Successfully updated the todo list. The current list is now:\n${todoListString}`
        : 'Successfully cleared the todo list.';

    return {
      llmContent,
      returnDisplay: { todos },
    };
  }
}

export class WriteTodosTool extends BaseDeclarativeTool<
  WriteTodosToolParams,
  ToolResult
> {
  static readonly Name = WRITE_TODOS_TOOL_NAME;

  constructor() {
    super(
      WriteTodosTool.Name,
      'WriteTodos',
      WRITE_TODOS_DESCRIPTION,
      Kind.Other,
      {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            description:
              'The complete list of todo items. This will replace the existing list.',
            items: {
              type: 'object',
              description: 'A single todo item.',
              properties: {
                description: {
                  type: 'string',
                  description: 'The description of the task.',
                },
                status: {
                  type: 'string',
                  description: 'The current status of the task.',
                  enum: TODO_STATUSES,
                },
              },
              required: ['description', 'status'],
              additionalProperties: false,
            },
          },
        },
        required: ['todos'],
        additionalProperties: false,
      },
    );
  }

  override get schema() {
    return {
      name: this.name,
      description: this.description,
      parametersJsonSchema: this.parameterSchema,
      responseJsonSchema: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                description: {
                  type: 'string',
                },
                status: {
                  type: 'string',
                  enum: TODO_STATUSES,
                },
              },
              required: ['description', 'status'],
              additionalProperties: false,
            },
          },
        },
        required: ['todos'],
        additionalProperties: false,
      },
    };
  }

  protected override validateToolParamValues(
    params: WriteTodosToolParams,
  ): string | null {
    const todos = params?.todos;
    if (!params || !Array.isArray(todos)) {
      return '`todos` parameter must be an array';
    }

    for (const todo of todos) {
      if (typeof todo !== 'object' || todo === null) {
        return 'Each todo item must be an object';
      }
      if (typeof todo.description !== 'string' || !todo.description.trim()) {
        return 'Each todo must have a non-empty description string';
      }
      if (!TODO_STATUSES.includes(todo.status)) {
        return `Each todo must have a valid status (${TODO_STATUSES.join(', ')})`;
      }
    }

    const inProgressCount = todos.filter(
      (todo: Todo) => todo.status === 'in_progress',
    ).length;

    if (inProgressCount > 1) {
      return 'Invalid parameters: Only one task can be "in_progress" at a time.';
    }

    return null;
  }

  protected createInvocation(
    params: WriteTodosToolParams,
    _messageBus?: MessageBus,
    _toolName?: string,
    _displayName?: string,
  ): ToolInvocation<WriteTodosToolParams, ToolResult> {
    return new WriteTodosToolInvocation(
      params,
      _messageBus,
      _toolName,
      _displayName,
    );
  }
}
