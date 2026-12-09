/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { AgentBuilderClient, ExperimentTask } from '@kbn/evals';
import type { ToolingLog } from '@kbn/tooling-log';
import { askQuestion, createAnswerAgent, deleteAnswerAgent } from './answering';
import type { LongMemEvalHistory } from './dataset';
import type {
  DreamingEventsExample,
  DreamingEventsOutput,
  DreamingKnowledge,
} from './dreaming_events';
import { historyYearsOf, toSessionEvents } from './dreaming_events';
import { collectDreamingUsage } from './dreaming_usage';
import { buildStageSpend, PRICE_TABLE_VERSION } from './spend';

export const AI_INDEX_PATH = '/api/context_engine/ai_index';
const SAVE_EVENT_PATH = '/api/context_engine/memory/_save_event';
const EXECUTION_PATH = '/api/workflows/executions';
export const EVENTS_STREAM = '.context-engine-session-events';
export const dreamingPath = (aiIndexId: string): string =>
  `/internal/context_engine/ai_index/${aiIndexId}/dreaming`;

export const PUBLIC_HEADERS = {
  'kbn-xsrf': 'context-engine-dreaming-spike',
  'elastic-api-version': '2023-10-31',
};
const INTERNAL_HEADERS = {
  'kbn-xsrf': 'context-engine-dreaming-spike',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};
export const KIBANA_ORIGIN_HEADERS = { 'x-elastic-product-origin': 'kibana' };

const SETTLE_WAIT_MS = 80_000;
const EVENTS_VISIBLE_TIMEOUT_MS = 5 * 60_000;
const EVENTS_VISIBLE_INTERVAL_MS = 3_000;
const DREAMING_TIMEOUT_MS = 40 * 60_000;
const POLL_INTERVAL_MS = 15_000;
const MAX_KNOWLEDGE = 200;
const MAX_ERROR_MESSAGE_LENGTH = 500;
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'skipped', 'timed_out']);

const FACT_INSTRUCTIONS =
  'The history of one person talking to an assistant. Record facts about the person: what they did, plan, own or prefer.';

/** The part of the Kibana client the task needs, so a test can stand in for it. */
export interface DreamingKbnClient {
  request: <T = unknown>(options: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }) => Promise<{ data: T }>;
}

export interface DreamingEventsIds {
  aiIndexId: string;
  backingIndex: string;
  sessionPrefix: string;
  answerAgentId: string;
}

/** The ids of one example's AI index, agent and sessions, unique to the run and the question. */
export const dreamingEventsIds = (runId: string, exampleId: string): DreamingEventsIds => {
  const aiIndexId = `lme-ev-${runId}-${exampleId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return {
    aiIndexId,
    answerAgentId: `lme-answer-${aiIndexId.slice('lme-ev-'.length)}`,
    backingIndex: `ai-index-idx-${aiIndexId}`,
    sessionPrefix: `${aiIndexId}-s`,
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const boundedMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_MESSAGE_LENGTH);

/**
 * Builds the task of one question: save the history as session events dated by session, let them
 * settle, run dreaming with the given connector, ask the question and return the knowledge it
 * wrote. Failures become typed, unscorable output, so one failed run cannot pass for a run with no
 * dates in it.
 */
const createExampleTask = ({
  kbnClient,
  esClient,
  agentBuilderClient,
  connectorId,
  modelId,
  history,
  ids: { aiIndexId, backingIndex, sessionPrefix, answerAgentId },
  log,
}: {
  kbnClient: DreamingKbnClient;
  esClient: Client;
  agentBuilderClient: Pick<AgentBuilderClient, 'converse'>;
  connectorId: string;
  /** The model the answer agent runs with, which prices its tokens. */
  modelId: string;
  history: LongMemEvalHistory;
  ids: DreamingEventsIds;
  log: ToolingLog;
}): ExperimentTask<DreamingEventsExample, DreamingEventsOutput> => {
  const saveHistory = async (): Promise<number> => {
    let eventCount = 0;
    for (const session of history.sessions) {
      const events = toSessionEvents(session);
      await kbnClient.request({
        method: 'POST',
        path: SAVE_EVENT_PATH,
        headers: PUBLIC_HEADERS,
        body: {
          session_id: `${sessionPrefix}${session.sessionId}`,
          ai_index_ids: [aiIndexId],
          events,
        },
      });
      eventCount += events.length;
    }
    return eventCount;
  };

  const waitUntilVisible = async (eventCount: number): Promise<void> => {
    const deadline = Date.now() + EVENTS_VISIBLE_TIMEOUT_MS;
    let visible = 0;
    while (visible < eventCount && Date.now() < deadline) {
      ({ count: visible } = await esClient.count(
        { index: EVENTS_STREAM, query: { term: { ai_index_id: aiIndexId } } },
        { headers: KIBANA_ORIGIN_HEADERS }
      ));
      if (visible < eventCount) {
        await sleep(EVENTS_VISIBLE_INTERVAL_MS);
      }
    }
    if (visible < eventCount) {
      throw new Error(`Only ${visible} of ${eventCount} events became visible`);
    }
  };

  const runDreaming = async (): Promise<string | undefined> => {
    const { data: run } = await kbnClient.request<{
      executions: Array<{ workflow_id: string; execution_id: string }>;
    }>({ method: 'POST', path: `${dreamingPath(aiIndexId)}/run`, headers: INTERNAL_HEADERS });
    const transcriptExecution = run.executions.find(({ workflow_id: id }) =>
      id.includes('transcript-dreaming')
    );
    if (!transcriptExecution) {
      throw new Error('The run started no transcript dreaming execution');
    }

    const executionIds = run.executions.map(({ execution_id: id }) => id);
    const deadline = Date.now() + DREAMING_TIMEOUT_MS;
    const statuses = new Map<string, string | undefined>();
    let pending = new Set(executionIds);
    while (pending.size > 0 && Date.now() < deadline) {
      for (const id of pending) {
        const { data } = await kbnClient.request<{ status?: string }>({
          method: 'GET',
          path: `${EXECUTION_PATH}/${id}`,
          headers: { ...PUBLIC_HEADERS, 'x-elastic-internal-origin': 'kibana' },
        });
        statuses.set(id, data.status);
      }
      pending = new Set(
        executionIds.filter((id) => !TERMINAL_STATUSES.has(statuses.get(id) ?? ''))
      );
      if (pending.size > 0) {
        await sleep(POLL_INTERVAL_MS);
      }
    }
    log.info(`Dreaming executions: ${JSON.stringify(Object.fromEntries(statuses))}`);
    // Another workflow of the run can end cancelled, so only the transcript dreaming is judged.
    return statuses.get(transcriptExecution.execution_id);
  };

  const readKnowledge = async (): Promise<DreamingKnowledge[]> => {
    await esClient.indices.refresh({ index: backingIndex });
    const { hits } = await esClient.search<{ type?: string; content?: string }>({
      index: backingIndex,
      size: MAX_KNOWLEDGE,
      query: { match_all: {} },
    });
    return hits.hits.map(({ _source: source }) => ({
      type: source?.type,
      content: source?.content ?? '',
    }));
  };

  return async ({ input }) => {
    try {
      await esClient.indices.create({ index: backingIndex });
      await kbnClient.request({
        method: 'POST',
        path: AI_INDEX_PATH,
        headers: PUBLIC_HEADERS,
        body: {
          id: aiIndexId,
          dest: { type: 'index', value: backingIndex },
          automations: [],
          sources: [],
        },
      });
      await kbnClient.request({
        method: 'PUT',
        path: dreamingPath(aiIndexId),
        headers: INTERNAL_HEADERS,
        body: {
          enabled: true,
          connector_id: connectorId,
          settle_minutes: 1,
          instructions: FACT_INSTRUCTIONS,
          facts: [
            { type: 'user_fact', description: 'Something the person did, owns, plans or prefers.' },
          ],
        },
      });

      const eventCount = await saveHistory();
      log.info(`Saved ${eventCount} events in ${history.sessions.length} sessions`);
      await waitUntilVisible(eventCount);
      // Dreaming reads only events that have settled for the configured minute.
      await sleep(SETTLE_WAIT_MS);

      const startedAt = Date.now();
      const transcriptStatus = await runDreaming();
      const dreamingDurationMs = Date.now() - startedAt;
      const knowledge = await readKnowledge();
      // Before dreaming is disabled, which deletes its workflows.
      const dreamingUsage = await collectDreamingUsage({ kbnClient, aiIndexId });
      const dreamingSpend = buildStageSpend(dreamingUsage.perConnector);
      log.info(
        `Dreaming used ${dreamingSpend.inputTokens} input and ${dreamingSpend.outputTokens} output tokens in ${dreamingUsage.executionsWithUsage} of ${dreamingUsage.executions} executions`
      );

      if (transcriptStatus !== 'completed') {
        return {
          finalResponse: null,
          taskStatus: 'error',
          errorMessage: `Transcript dreaming ended ${transcriptStatus}`,
          dreamingSpend,
        };
      }

      await createAnswerAgent({ kbnClient, agentId: answerAgentId, aiIndexId });
      const answer = await askQuestion({
        agentBuilderClient,
        agentId: answerAgentId,
        question: String(input?.question),
        questionDate: String(input?.questionDate),
      });
      const answeringSpend = buildStageSpend({ [modelId]: answer.tokens });
      const answered = answer.message.trim().length > 0;

      return {
        finalResponse: answered ? answer.message : null,
        taskStatus: answered ? 'ok' : 'error',
        ...(answered ? {} : { errorCode: 'empty_answer' as const }),
        traceId: answer.traceId,
        answerDurationMs: answer.durationMs,
        tokensUsed: {
          prompt: answer.tokens.inputTokens,
          completion: answer.tokens.outputTokens,
          total: answer.tokens.inputTokens + answer.tokens.outputTokens,
          cached: answer.tokens.cachedTokens,
        },
        dreamingSpend,
        answeringSpend,
        priceTableVersion: PRICE_TABLE_VERSION,
        sessionCount: history.sessions.length,
        eventCount,
        historyYears: historyYearsOf(history.sessions),
        currentYear: String(new Date().getUTCFullYear()),
        transcriptStatus,
        dreamingDurationMs,
        knowledge,
      };
    } catch (error) {
      return { finalResponse: null, taskStatus: 'error', errorMessage: boundedMessage(error) };
    }
  };
};

/** Removes what one question created. Each step is tried on its own, since a run may stop part way. */
export const cleanupDreamingEventsExample = async ({
  kbnClient,
  esClient,
  ids: { aiIndexId, backingIndex, answerAgentId },
  log,
}: {
  kbnClient: DreamingKbnClient;
  esClient: Client;
  ids: DreamingEventsIds;
  log: ToolingLog;
}): Promise<void> => {
  const results = await Promise.allSettled([
    deleteAnswerAgent({ kbnClient, agentId: answerAgentId }),
    kbnClient.request({
      method: 'DELETE',
      path: `${AI_INDEX_PATH}/${aiIndexId}?delete_knowledge_indicators=true&delete_automations=true`,
      headers: PUBLIC_HEADERS,
    }),
    esClient.indices.delete({ index: backingIndex }, { ignore: [404] }),
    esClient.deleteByQuery(
      {
        index: EVENTS_STREAM,
        query: { term: { ai_index_id: aiIndexId } },
        refresh: true,
        conflicts: 'proceed',
      },
      { headers: KIBANA_ORIGIN_HEADERS, ignore: [404] }
    ),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') {
      log.warning(`Dreaming cleanup step failed for ${aiIndexId}: ${String(result.reason)}`);
    }
  }
};

/** Builds the task of the experiment: each example is one question, run on its own AI index. */
export const createDreamingEventsTask = ({
  histories,
  runId,
  ...exampleOptions
}: {
  kbnClient: DreamingKbnClient;
  esClient: Client;
  agentBuilderClient: Pick<AgentBuilderClient, 'converse'>;
  connectorId: string;
  modelId: string;
  histories: ReadonlyMap<string, LongMemEvalHistory>;
  runId: string;
  log: ToolingLog;
}): ExperimentTask<DreamingEventsExample, DreamingEventsOutput> => {
  return async (example) => {
    const history = histories.get(example.id);
    if (!history) {
      return {
        finalResponse: null,
        taskStatus: 'error',
        errorMessage: `No history loaded for ${example.id}`,
      };
    }
    const ids = dreamingEventsIds(runId, example.id);
    try {
      return await createExampleTask({ ...exampleOptions, history, ids })(example);
    } finally {
      await cleanupDreamingEventsExample({ ...exampleOptions, ids });
    }
  };
};
