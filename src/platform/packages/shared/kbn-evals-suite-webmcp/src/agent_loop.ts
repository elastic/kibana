/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * A plain tool-calling loop over the Kibana inference client: `@kbn/evals`
 * provides no agent loop and no MCP support, so the suite owns both. The
 * loop is the task under test; the arm only changes which tools it sees.
 */
import {
  MessageRole,
  ToolChoiceType,
  type BoundInferenceClient,
  type Message,
  type ToolDefinition,
  type ToolSchema,
} from '@kbn/inference-common';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { McpSession } from './mcp_session';

export interface LoopToolCall {
  name: string;
  args: Record<string, unknown>;
  ms: number;
  isError: boolean;
}

export interface LoopResult {
  answer: string;
  turns: number;
  toolCalls: LoopToolCall[];
  elapsedMs: number;
  timedOut: boolean;
  failure?: string;
  transcript: Message[];
}

const toDefinitions = (tools: Tool[]): Record<string, ToolDefinition> =>
  Object.fromEntries(
    tools.map((tool) => [
      tool.name,
      {
        description: tool.description ?? tool.name,
        // MCP tools advertise JSON Schema; the inference tool schema is a compatible subset.
        schema: tool.inputSchema as unknown as ToolSchema,
      },
    ])
  );

export async function runAgentLoop({
  inferenceClient,
  mcp,
  tools,
  system,
  prompt,
  budgetMs,
  maxTurns,
}: {
  inferenceClient: BoundInferenceClient;
  mcp: McpSession;
  tools: Tool[];
  system: string;
  prompt: string;
  budgetMs: number;
  maxTurns: number;
}): Promise<LoopResult> {
  const started = Date.now();
  const definitions = toDefinitions(tools);
  const transcript: Message[] = [{ role: MessageRole.User, content: prompt }];
  const toolCalls: LoopToolCall[] = [];
  const elapsed = () => Date.now() - started;
  const done = (partial: Partial<LoopResult>): LoopResult => ({
    answer: '',
    turns: transcript.filter((m) => m.role === MessageRole.Assistant).length,
    toolCalls,
    elapsedMs: elapsed(),
    timedOut: false,
    transcript,
    ...partial,
  });

  for (let turn = 0; turn < maxTurns; turn++) {
    if (elapsed() > budgetMs) return done({ timedOut: true });
    let response;
    try {
      response = await inferenceClient.chatComplete({
        stream: false,
        system,
        messages: transcript,
        tools: definitions,
        toolChoice: ToolChoiceType.auto,
      });
    } catch (error) {
      return done({
        failure: `chatComplete failed: ${error instanceof Error ? error.message : error}`,
      });
    }
    transcript.push({
      role: MessageRole.Assistant,
      content: response.content,
      toolCalls: response.toolCalls,
    });
    if (!response.toolCalls.length) {
      return done({ answer: response.content ?? '' });
    }
    for (const call of response.toolCalls) {
      if (elapsed() > budgetMs) return done({ timedOut: true });
      const args = (call.function.arguments ?? {}) as Record<string, unknown>;
      const callStarted = Date.now();
      let text: string;
      let isError = false;
      try {
        ({ text, isError } = await mcp.call(call.function.name, args));
      } catch (error) {
        text = `tool call failed: ${error instanceof Error ? error.message : String(error)}`;
        isError = true;
      }
      toolCalls.push({ name: call.function.name, args, ms: Date.now() - callStarted, isError });
      transcript.push({
        role: MessageRole.Tool,
        name: call.function.name,
        toolCallId: call.toolCallId,
        response: { text, isError },
      });
    }
  }
  return done({ failure: `no final answer after ${maxTurns} turns` });
}
