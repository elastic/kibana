/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingKbnClient } from './dreaming_events_task';
import type { TakeRetry } from './retry_budget';
import { flaggedIndexReads } from './tool_evidence';
import type { TokenCounts } from './spend';

const AGENT_API_PATH = '/api/agent_builder/agents';
const CONVERSE_PATH = '/api/agent_builder/converse';
const AGENT_API_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-evals',
  'elastic-api-version': '2023-10-31',
};
const ANSWER_INSTRUCTIONS =
  'Answer the question about the user from what you can recall. If the memory does not hold the answer, say so.';

export interface Answer {
  message: string;
  tokens: TokenCounts;
  toolCalls: string[];
  /**
   * How many recall calls the round made, how many came back as an error, and how many came back
   * with nothing. `recalledItemIds` are the AI index items the calls returned, which is the
   * knowledge the agent was shown.
   */
  recallCalls: number;
  recallErrors: number;
  recallEmpty: number;
  recalledItemIds: string[];
  /**
   * The raw session events or evaluation indices a data tool was pointed at, which the agent is not
   * meant to answer from. Recorded and logged, not failed on.
   */
  flaggedIndexReads: string[];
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

const RECALL_TOOL_ID = 'recall';
const ERROR_RESULT_TYPE = 'error';
const AI_INDEX_SOURCE_PREFIX = 'ai_index:';

/**
 * A recall that fails comes back as an error result, and one that finds nothing as an empty list,
 * so a round that lost its memory, or never had any, shows in the steps without reading any text.
 */
const readRecall = (
  steps: NonNullable<ConverseResponse['steps']>
): Pick<Answer, 'recallCalls' | 'recallErrors' | 'recallEmpty' | 'recalledItemIds'> => {
  const calls = steps.filter(
    ({ type, tool_id: toolId }) => type === 'tool_call' && toolId === RECALL_TOOL_ID
  );
  let recallErrors = 0;
  let recallEmpty = 0;
  const recalledItemIds = new Set<string>();
  for (const { results = [] } of calls) {
    if (results.some(({ type }) => type === ERROR_RESULT_TYPE)) {
      recallErrors++;
      continue;
    }
    const hits = results.flatMap(({ data }) => data?.results ?? []);
    if (hits.length === 0) {
      recallEmpty++;
    }
    for (const { id, source } of hits) {
      if (id && source?.startsWith(AI_INDEX_SOURCE_PREFIX)) {
        recalledItemIds.add(id);
      }
    }
  }
  return {
    recallCalls: calls.length,
    recallErrors,
    recallEmpty,
    recalledItemIds: [...recalledItemIds],
  };
};

/** A round with no memory to answer from: it never recalled, or every recall failed or found nothing. */
export const answeredWithoutMemory = ({
  recallCalls,
  recallErrors,
  recallEmpty,
}: Pick<Answer, 'recallCalls' | 'recallErrors' | 'recallEmpty'>): boolean =>
  recallCalls === 0 || recallErrors + recallEmpty === recallCalls;

interface ConverseResponse {
  response?: { message?: string };
  steps?: Array<{
    type?: string;
    tool_id?: string;
    params?: Record<string, unknown>;
    results?: Array<{
      type?: string;
      data?: { results?: Array<{ id?: string; source?: string }> };
    }>;
  }>;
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
    ...readRecall(data.steps ?? []),
    flaggedIndexReads: flaggedIndexReads(data.steps ?? []),
    toolCalls: (data.steps ?? []).flatMap(({ type, tool_id: toolId }) =>
      type === 'tool_call' && toolId ? [toolId] : []
    ),
    traceId: Array.isArray(data.trace_id) ? data.trace_id.at(-1) : data.trace_id,
    durationMs: Date.now() - startedAt,
  };
};

/** A round whose recall calls all failed answered without its memory, so its answer says nothing. */
export const lostItsMemory = ({ recallCalls, recallErrors }: Answer): boolean =>
  recallCalls > 0 && recallErrors === recallCalls;

/**
 * Asks again when a round lost its memory, since only the answer step is redone and not dreaming.
 * Returns the last answer, and the ones before it, whose tokens were spent all the same.
 */
export const askUntilRecalled = async ({
  ask,
  takeRetry,
  maxAsks = 3,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}: {
  ask: () => Promise<Answer>;
  takeRetry: TakeRetry;
  maxAsks?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ answer: Answer; discarded: Answer[] }> => {
  const discarded: Answer[] = [];
  for (let asked = 1; ; asked++) {
    const answer = await ask();
    if (!lostItsMemory(answer) || asked >= maxAsks) {
      return { answer, discarded };
    }
    const grant = takeRetry('recall failed');
    if (!grant) {
      return { answer, discarded };
    }
    discarded.push(answer);
    await sleep(grant.waitMs);
  }
};
