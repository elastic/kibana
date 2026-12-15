/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';

// The details are model-controlled and stored on the failed step, so they are bounded.
const MAX_DETAIL_LENGTH = 500;
const MAX_TOOL_CALLS = 5;

interface RawToolCall {
  name?: string;
  args?: unknown;
  error?: string;
}

interface RawModelMessage {
  content?: unknown;
  additional_kwargs?: Record<string, unknown>;
  response_metadata?: Record<string, unknown>;
  tool_calls?: RawToolCall[];
  invalid_tool_calls?: RawToolCall[];
}

const truncate = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  return text.length > MAX_DETAIL_LENGTH
    ? `${text.slice(0, MAX_DETAIL_LENGTH)}... (truncated)`
    : text;
};

const summarizeToolCalls = (toolCalls: RawToolCall[] | undefined) =>
  toolCalls?.length
    ? toolCalls.slice(0, MAX_TOOL_CALLS).map(({ name, args, error }) => ({
        name: truncate(name),
        args: truncate(args),
        ...(error !== undefined ? { error: truncate(error) } : {}),
      }))
    : undefined;

const hasResponse = (parsed: unknown): parsed is { response: unknown } =>
  typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && 'response' in parsed;

/**
 * Unwraps the `response` property of the structured output, or throws an `InvalidModelResponse`
 * error describing what the model returned instead.
 *
 * `parsed` is null when the model made no tool call, called a tool with another name or returned
 * tool arguments that could not be parsed. For a JSON schema the tool arguments are not validated,
 * so `parsed` can also be an object without the `response` wrapper.
 */
export function getStructuredResponse({
  parsed,
  raw,
}: {
  parsed: unknown;
  raw: RawModelMessage;
}): unknown {
  if (hasResponse(parsed)) {
    return parsed.response;
  }

  const refusal = raw.additional_kwargs?.refusal;
  const toolCalls = summarizeToolCalls(raw.tool_calls);
  const invalidToolCalls = summarizeToolCalls(raw.invalid_tool_calls);

  throw new ExecutionError({
    type: 'InvalidModelResponse',
    message: 'The model response did not match the schema.',
    details: {
      content: truncate(raw.content),
      ...(typeof refusal === 'string' ? { refusal: truncate(refusal) } : {}),
      ...(toolCalls ? { toolCalls } : {}),
      ...(invalidToolCalls ? { invalidToolCalls } : {}),
      metadata: raw.response_metadata ?? {},
    },
  });
}
