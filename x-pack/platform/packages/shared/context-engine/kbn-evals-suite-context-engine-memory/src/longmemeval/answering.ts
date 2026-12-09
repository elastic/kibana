/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderClient } from '@kbn/evals';
import type { DreamingKbnClient } from './dreaming_events_task';
import type { TokenCounts } from './spend';

const AGENT_API_PATH = '/api/agent_builder/agents';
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

/** Asks the answer agent the question, and reads the tokens its round used. */
export const askQuestion = async ({
  agentBuilderClient,
  agentId,
  question,
  questionDate,
}: {
  agentBuilderClient: Pick<AgentBuilderClient, 'converse'>;
  agentId: string;
  question: string;
  questionDate: string;
}): Promise<Answer> => {
  const startedAt = Date.now();
  const response = await agentBuilderClient.converse({
    agentId,
    input: buildQuestionPrompt({ question, questionDate }),
  });
  const { prompt = 0, completion = 0, cached = 0 } = response.tokensUsed ?? {};

  return {
    message: response.message,
    tokens: { inputTokens: prompt, outputTokens: completion, cachedTokens: cached },
    toolCalls: response.steps.flatMap(({ type, tool_id: toolId }) =>
      type === 'tool_call' && toolId ? [toolId] : []
    ),
    traceId: response.traceId,
    durationMs: Date.now() - startedAt,
  };
};
