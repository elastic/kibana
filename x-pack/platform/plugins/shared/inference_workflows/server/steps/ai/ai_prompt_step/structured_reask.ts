/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OutputParserException } from '@langchain/core/output_parsers';

export const STRUCTURED_OUTPUT_TOOL_NAME = 'extract_structured_response';

/** Re-asks after an unusable structured reply. EIS cannot force the tool call, so it is retried. */
export const STRUCTURED_REASK_RETRIES = 1;
const STRUCTURED_REASK_MAX_REPLY_LENGTH = 20000;
const STRUCTURED_REASK_MAX_ERROR_LENGTH = 1000;

export interface UsageMetadata {
  input_tokens: number;
  output_tokens: number;
  total_tokens?: number;
  input_token_details?: { cache_read?: number };
}

const sumOptional = (a?: number, b?: number): number | undefined =>
  a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);

/** Adds two usage records; a missing side is ignored. */
export const addUsage = (a?: UsageMetadata, b?: UsageMetadata): UsageMetadata | undefined => {
  if (!a || !b) return a ?? b;
  const total = sumOptional(
    a.total_tokens ?? a.input_tokens + a.output_tokens,
    b.total_tokens ?? b.input_tokens + b.output_tokens
  );
  const cached = sumOptional(a.input_token_details?.cache_read, b.input_token_details?.cache_read);
  return {
    ...b,
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    ...(total !== undefined ? { total_tokens: total } : {}),
    ...(cached !== undefined
      ? { input_token_details: { ...b.input_token_details, cache_read: cached } }
      : {}),
  };
};

/**
 * Explains why a structured-output reply has no parsed response: which tools the model called and
 * how long its text reply was. The text itself is left out: this message is logged and stored with
 * the failed step, and the model may echo alert or user data.
 */
export const describeMissingStructuredResponse = (raw: {
  content?: unknown;
  tool_calls?: Array<{ name: string }>;
}): string => {
  const toolNames = (raw.tool_calls ?? []).map(({ name }) => name);
  const text = typeof raw.content === 'string' ? raw.content.trim() : '';
  const calls = toolNames.length
    ? `it called ${toolNames.join(', ')} instead of ${STRUCTURED_OUTPUT_TOOL_NAME}`
    : 'it called no tool';
  const reply = text ? `; it replied with ${text.length} characters of text` : '';
  return `The model returned no structured response: ${calls}${reply}`;
};

/** An OutputParserException message with any embedded model output replaced by its length. */
export const describeParserFailure = ({ message, llmOutput }: OutputParserException): string => {
  if (!llmOutput || !message.includes(llmOutput)) return message;
  return message.split(llmOutput).join(`<${llmOutput.length} characters of model output>`);
};

/** The model's raw tool-call arguments from an OutputParserException, else its llmOutput. */
export const getParserFailureReply = ({ llmOutput }: OutputParserException): string => {
  if (!llmOutput) return '';
  try {
    const toolCalls: unknown = JSON.parse(llmOutput);
    if (Array.isArray(toolCalls)) {
      // A serialized tool-call list: the arguments of the first call, or nothing when it is empty.
      const args = toolCalls[0]?.function?.arguments;
      if (typeof args === 'string') return args;
      if (toolCalls.length === 0) return '';
    }
  } catch {
    // llmOutput is not JSON; use it as is
  }
  return llmOutput;
};

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max)}…` : value;

/** The model's failed reply and the reason, followed by the instruction to answer through the tool. */
export const buildReaskMessages = (
  previousReply: string,
  reason: string
): Array<{ role: string; content: string }> => [
  {
    role: 'assistant',
    content: truncate(previousReply.trim(), STRUCTURED_REASK_MAX_REPLY_LENGTH) || '(empty reply)',
  },
  {
    role: 'user',
    content:
      `Your previous reply could not be used: ${truncate(
        reason,
        STRUCTURED_REASK_MAX_ERROR_LENGTH
      )}\n` +
      `Call ${STRUCTURED_OUTPUT_TOOL_NAME} exactly once, with arguments that match its schema. ` +
      'Do not answer in plain text.',
  },
];
