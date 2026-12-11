/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingKbnClient } from './dreaming_events_task';
import type { TokenCounts } from './spend';

const AGENT_API_PATH = '/api/agent_builder/agents';
const CONVERSE_PATH = '/api/agent_builder/converse';
const AGENT_API_HEADERS = {
  'kbn-xsrf': 'context-engine-dreaming-spike',
  'elastic-api-version': '2023-10-31',
};
const ANSWER_INSTRUCTIONS =
  'Answer the question about the user from what you can recall. If the memory does not hold the answer, say so.';

export interface Answer {
  message: string;
  tokens: TokenCounts;
  toolCalls: string[];
  /** How many times the model was called. Each call sends the whole context again. */
  llmCalls?: number;
  /** The input of the last call, which is the size of the context the round ended with. */
  lastCallInputTokens?: number;
  traceId?: string;
  durationMs: number;
}

/** Creates an agent that can recall the knowledge of the AI index, to answer the question with. */
export const createAnswerAgent = async ({
  kbnClient,
  agentId,
  aiIndexId,
}: {
  kbnClient: DreamingKbnClient;
  agentId: string;
  aiIndexId: string;
}): Promise<void> => {
  await kbnClient.request({
    method: 'POST',
    path: AGENT_API_PATH,
    headers: AGENT_API_HEADERS,
    body: {
      id: agentId,
      name: 'LongMemEval answer agent',
      description: 'Answers the LongMemEval question from the dreamed knowledge.',
      configuration: {
        instructions: ANSWER_INSTRUCTIONS,
        tools: [{ tool_ids: ['*'] }],
        ai_indices: [aiIndexId],
      },
    },
  });
};

export const deleteAnswerAgent = async ({
  kbnClient,
  agentId,
}: {
  kbnClient: DreamingKbnClient;
  agentId: string;
}): Promise<void> => {
  await kbnClient.request({
    method: 'DELETE',
    path: `${AGENT_API_PATH}/${encodeURIComponent(agentId)}`,
    headers: AGENT_API_HEADERS,
  });
};

export const buildQuestionPrompt = ({
  question,
  questionDate,
}: {
  question: string;
  questionDate: string;
}): string =>
  [
    `Current Date: ${questionDate}`,
    '',
    "Treat the Current Date above as today's date for this question.",
    '',
    `Question: ${question}`,
  ].join('\n');

interface ConverseResponse {
  response?: { message?: string };
  steps?: Array<{ type?: string; tool_id?: string }>;
  trace_id?: string | string[];
  model_usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cached_input_tokens?: number;
    llm_calls?: number;
    last_call_input_tokens?: number;
  };
}

/**
 * Asks the answer agent the question, and reads the tokens its round used. It goes through the
 * given client, so a client scoped to a space asks in that space.
 */
export const askQuestion = async ({
  kbnClient,
  agentId,
  connectorId,
  question,
  questionDate,
}: {
  kbnClient: DreamingKbnClient;
  agentId: string;
  connectorId: string;
  question: string;
  questionDate: string;
}): Promise<Answer> => {
  const startedAt = Date.now();
  const { data } = await kbnClient.request<ConverseResponse>({
    method: 'POST',
    path: CONVERSE_PATH,
    headers: AGENT_API_HEADERS,
    body: {
      agent_id: agentId,
      connector_id: connectorId,
      input: buildQuestionPrompt({ question, questionDate }),
      // Run the agent inside this request, not in a background task.
      _execution_mode: 'local',
    },
  });
  const {
    input_tokens: inputTokens = 0,
    output_tokens: outputTokens = 0,
    cached_input_tokens: cachedTokens = 0,
    llm_calls: llmCalls,
    last_call_input_tokens: lastCallInputTokens,
  } = data.model_usage ?? {};

  return {
    message: data.response?.message ?? '',
    tokens: { inputTokens, outputTokens, cachedTokens },
    llmCalls,
    lastCallInputTokens,
    toolCalls: (data.steps ?? []).flatMap(({ type, tool_id: toolId }) =>
      type === 'tool_call' && toolId ? [toolId] : []
    ),
    traceId: Array.isArray(data.trace_id) ? data.trace_id.at(-1) : data.trace_id,
    durationMs: Date.now() - startedAt,
  };
};
