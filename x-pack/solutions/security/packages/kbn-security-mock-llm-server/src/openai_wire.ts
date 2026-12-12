/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChatCompletionRequest, JsonObject, PlannedResponse } from './types';

const MAX_STREAM_PIECES = 20;

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ResponseMeta {
  id: string;
  model: string;
  created: number;
}

/** About four characters per token, close enough for budget and throughput tests. */
export const estimateTokens = (text: string): number => Math.max(1, Math.ceil(text.length / 4));

const getCompletionText = (planned: PlannedResponse): string =>
  planned.kind === 'tool_call' ? JSON.stringify(planned.arguments) : planned.content;

export const getUsage = (request: ChatCompletionRequest, planned: PlannedResponse): Usage => {
  const promptTokens = estimateTokens(
    JSON.stringify({ messages: request.messages, tools: request.tools ?? [] })
  );
  const completionTokens = estimateTokens(getCompletionText(planned));
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  };
};

const getFinishReason = (planned: PlannedResponse) =>
  planned.kind === 'tool_call' ? 'tool_calls' : 'stop';

const getToolCallId = ({ id }: ResponseMeta) => `call_${id}`;

export const buildCompletionBody = (
  meta: ResponseMeta,
  planned: PlannedResponse,
  usage: Usage
): JsonObject => {
  const message: JsonObject =
    planned.kind === 'tool_call'
      ? {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: getToolCallId(meta),
              type: 'function',
              function: { name: planned.name, arguments: JSON.stringify(planned.arguments) },
            },
          ],
        }
      : { role: 'assistant', content: planned.content };

  return {
    id: meta.id,
    object: 'chat.completion',
    created: meta.created,
    model: meta.model,
    choices: [{ index: 0, message, finish_reason: getFinishReason(planned) }],
    usage: { ...usage },
  };
};

const splitIntoPieces = (text: string): string[] => {
  if (text.length === 0) {
    return [];
  }
  const size = Math.max(16, Math.ceil(text.length / MAX_STREAM_PIECES));
  return Array.from({ length: Math.ceil(text.length / size) }, (_, index) =>
    text.slice(index * size, index * size + size)
  );
};

/**
 * The `data:` payloads of a streamed completion. Every chunk sets `object`, and the last one
 * carries `usage` with empty `choices`, as the Kibana OpenAI stream parsers expect.
 */
export const buildStreamChunks = (
  meta: ResponseMeta,
  planned: PlannedResponse,
  usage: Usage
): JsonObject[] => {
  const toChunk = (delta: JsonObject, finishReason: string | null = null): JsonObject => ({
    id: meta.id,
    object: 'chat.completion.chunk',
    created: meta.created,
    model: meta.model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });

  const bodyChunks =
    planned.kind === 'tool_call'
      ? [
          toChunk({
            tool_calls: [
              {
                index: 0,
                id: getToolCallId(meta),
                type: 'function',
                function: { name: planned.name, arguments: '' },
              },
            ],
          }),
          ...splitIntoPieces(JSON.stringify(planned.arguments)).map((piece) =>
            toChunk({ tool_calls: [{ index: 0, function: { arguments: piece } }] })
          ),
        ]
      : splitIntoPieces(planned.content).map((piece) => toChunk({ content: piece }));

  return [
    toChunk({ role: 'assistant', content: '' }),
    ...bodyChunks,
    toChunk({}, getFinishReason(planned)),
    {
      id: meta.id,
      object: 'chat.completion.chunk',
      created: meta.created,
      model: meta.model,
      choices: [],
      usage: { ...usage },
    },
  ];
};
