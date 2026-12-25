/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { ExperimentTask } from '@kbn/evals';
import type { ToolingLog } from '@kbn/tooling-log';
import type { EisModelPrices } from '@kbn/eis-model-pricing';
import {
  answeredWithoutMemory,
  askQuestion,
  askUntilRecalled,
  createAnswerAgent,
  deleteAnswerAgent,
  lostItsMemory,
} from './answering';
import type { Answer } from './answering';
import { SESSION_EVENTS_STREAM } from './constants';
import type { LongMemEvalHistory } from './dataset';
import type {
  DreamingEventsExample,
  DreamingEventsOutput,
  DreamingKnowledge,
} from './dreaming_events';
import { citedSessionIdsOf, historyYearsOf, toSessionEvents } from './dreaming_events';
import type { ResolvedDreamingTemplate } from './dreaming_template';
import { collectDreamingUsage } from './dreaming_usage';
import { looksLikeRefusal } from './refusal';
import type { TakeRetry } from './retry_budget';
import type { RunGuard } from './run_guard';
import { buildStageSpend } from './spend';
import type { SpendCall, StageSpend } from './spend';
import { isTransientError, TransientRunError } from './transient_errors';

export const AI_INDEX_PATH = '/api/context_engine/ai_index';
const SAVE_EVENT_PATH = '/api/context_engine/memory/_save_event';
const EXECUTION_PATH = '/api/workflows/executions';
export const EVENTS_STREAM = SESSION_EVENTS_STREAM;
export const dreamingPath = (aiIndexId: string): string =>
  `/internal/context_engine/ai_index/${aiIndexId}/dreaming`;

export const PUBLIC_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-evals',
  'elastic-api-version': '2023-10-31',
};
const INTERNAL_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-evals',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};
/**
 * The session events live in a system data stream, which Elasticsearch only lets Kibana read and
 * write. The eval counts and deletes the events of its own AI indices there, so those requests say
 * Kibana is their product origin. This is for the test only, and every use is scoped to one AI
 * index by `ai_index_id`.
 */
export const KIBANA_ORIGIN_HEADERS = { 'x-elastic-product-origin': 'kibana' };

/**
 * Dreaming leaves events saved less than this long ago for the next run. The product's smallest
 * setting is a minute (`MIN_TRANSCRIPT_SETTLE_MINUTES`), so it cannot be shortened further.
 */
const SETTLE_MINUTES = 1;
/** The settle window, plus a margin for the clocks of the two sides. */
const SETTLE_WAIT_MS = SETTLE_MINUTES * 60_000 + 20_000;
/**
 * Part of the id of the workflow that dreams the transcripts. It must match the product's workflow
 * id, which the eval does not own. When the product renames it, the run fails saying what it looked
 * for and what the run started.
 */
const TRANSCRIPT_DREAMING_WORKFLOW = 'transcript-dreaming';
const EVENTS_VISIBLE_TIMEOUT_MS = 5 * 60_000;
const EVENTS_VISIBLE_INTERVAL_MS = 3_000;
const DREAMING_TIMEOUT_MS = 40 * 60_000;
const POLL_INTERVAL_MS = 15_000;
const CANCEL_WAIT_MS = 2 * 60_000;
const CANCEL_POLL_INTERVAL_MS = 5_000;
const KNOWLEDGE_PAGE_SIZE = 200;
/** A history that dreams into more than this is a problem to look at, not something to cut off. */
const MAX_KNOWLEDGE = 2_000;
const KNOWLEDGE_SCROLL = '1m';
const MAX_ERROR_MESSAGE_LENGTH = 500;
export const MAX_ATTEMPTS = 2;
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'skipped', 'timed_out']);

/** The part of the Kibana client the task needs, so a test can stand in for it. */
export interface DreamingKbnClient {
  request: <T = unknown>(options: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }) => Promise<{ data: T }>;
}

/** The part of the Kibana client that creates and configures a space. */
export interface DreamingSpaceClient {
  spaces: {
    create: (body: { id: string; name: string }) => Promise<unknown>;
    delete: (id: string) => Promise<unknown>;
  };
  uiSettings: {
    update: (updates: Record<string, boolean>, options: { space: string }) => Promise<unknown>;
    waitForEventualCacheRefresh: () => Promise<unknown>;
  };
}

/** Sends every request of a question into its own space, so the questions share nothing. */
export interface StartedExecution {
  workflow_id: string;
  execution_id: string;
}

/** The execution of the transcript dreaming workflow, or an error naming what was started instead. */
export const findTranscriptExecution = (
  executions: readonly StartedExecution[]
): StartedExecution => {
  const found = executions.find(({ workflow_id: id }) => id.includes(TRANSCRIPT_DREAMING_WORKFLOW));
  if (!found) {
    const started = executions.map(({ workflow_id: id }) => id).join(', ') || 'no workflows';
    throw new Error(
      `No workflow with '${TRANSCRIPT_DREAMING_WORKFLOW}' in its id was started. The run started: ${started}`
    );
  }
  return found;
};

/** The question and its date, or why the example cannot be asked. Checked before anything is created. */
export const readQuestion = (
  input: Partial<DreamingEventsExample['input']> | undefined
): { question: string; questionDate: string } | { problem: string } => {
  const { question, questionDate } = input ?? {};
  if (typeof question !== 'string' || question.trim() === '') {
    return { problem: 'The example has no question' };
  }
  if (typeof questionDate !== 'string' || questionDate.trim() === '') {
    return { problem: 'The example has no question date' };
  }
  return { question, questionDate };
};

export const inSpace = (kbnClient: DreamingKbnClient, spaceId: string): DreamingKbnClient => ({
  request: (options) => kbnClient.request({ ...options, path: `/s/${spaceId}${options.path}` }),
});

export interface DreamingEventsIds {
  spaceId: string;
  aiIndexId: string;
  backingIndex: string;
  sessionPrefix: string;
  answerAgentId: string;
}

/**
 * The ids of one example's AI index, agent and sessions, unique to the run, the question and the
 * attempt. A new attempt gets new ids, because the events of the one before cannot be deleted.
 */
export const dreamingEventsIds = (
  runId: string,
  exampleId: string,
  attempt = 0
): DreamingEventsIds => {
  const retry = attempt > 0 ? `-a${attempt}` : '';
  const aiIndexId = `lme-ev-${runId}-${exampleId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${retry}`;
  return {
    spaceId: aiIndexId,
    aiIndexId,
    answerAgentId: `lme-answer-${aiIndexId.slice('lme-ev-'.length)}`,
    backingIndex: `ai-index-idx-${aiIndexId}`,
    sessionPrefix: `${aiIndexId}-s`,
  };
};

/** A failure another attempt can get past, as opposed to one the code or the setup caused. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const boundedMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_MESSAGE_LENGTH);

/**
 * Builds the task of one question: save the history as session events dated by session, let them
 * settle, run dreaming with the given connector, ask the question and return the knowledge it
 * wrote. Failures become typed, unscorable output, so one failed run cannot pass for a run with no
 * dates in it.
 */
/**
 * What recall can still return: not soft-deleted and not expired, the same lifecycle the product
 * applies. Dreaming soft-deletes items without removing their content or references, so counting
 * them would score evidence that recall can no longer find.
 */
const LIVE_KNOWLEDGE_QUERY = {
  bool: {
    filter: [
      {
        bool: {
          should: [
            { bool: { must_not: { exists: { field: 'governance.lifecycle.status' } } } },
            { term: { 'governance.lifecycle.status': 'active' } },
          ],
          minimum_should_match: 1,
        },
      },
      {
        bool: {
          should: [
            { bool: { must_not: { exists: { field: 'expires_at' } } } },
            { range: { expires_at: { gt: 'now' } } },
          ],
          minimum_should_match: 1,
        },
      },
    ],
  },
};

interface KnowledgeSource {
  type?: string;
  content?: string;
  references?: Array<{ uri?: string }>;
}

/**
 * Reads everything dreaming wrote to the AI index, page by page. The scores are worked out from
 * this list, so a list cut short would give wrong scores without saying so; past the ceiling the
 * question fails instead.
 */
export const readKnowledge = async ({
  esClient,
  backingIndex,
  sessionPrefix,
}: {
  esClient: Client;
  backingIndex: string;
  sessionPrefix: string;
}): Promise<DreamingKnowledge[]> => {
  await esClient.indices.refresh({ index: backingIndex });
  const knowledge: DreamingKnowledge[] = [];
  let page = await esClient.search<KnowledgeSource>({
    index: backingIndex,
    size: KNOWLEDGE_PAGE_SIZE,
    scroll: KNOWLEDGE_SCROLL,
    query: LIVE_KNOWLEDGE_QUERY,
  });
  const scrollId = page._scroll_id;

  try {
    while (page.hits.hits.length > 0) {
      for (const { _id: id, _source: source } of page.hits.hits) {
        knowledge.push({
          id,
          type: source?.type,
          content: source?.content ?? '',
          citedSessionIds: citedSessionIdsOf(source?.references, sessionPrefix),
        });
      }
      if (knowledge.length > MAX_KNOWLEDGE) {
        throw new Error(`Dreaming wrote more than ${MAX_KNOWLEDGE} knowledge indicators`);
      }
      if (!page._scroll_id) {
        break;
      }
      page = await esClient.scroll<KnowledgeSource>({
        scroll_id: page._scroll_id,
        scroll: KNOWLEDGE_SCROLL,
      });
    }
  } finally {
    if (scrollId) {
      await esClient.clearScroll({ scroll_id: scrollId }).catch(() => undefined);
    }
  }
  return knowledge;
};

const EXECUTION_HEADERS = { ...PUBLIC_HEADERS, 'x-elastic-internal-origin': 'kibana' };

const executionStatus = async (
  kbnClient: DreamingKbnClient,
  id: string
): Promise<string | undefined> => {
  const { data } = await kbnClient.request<{ status?: string }>({
    method: 'GET',
    path: `${EXECUTION_PATH}/${id}`,
    headers: EXECUTION_HEADERS,
  });
  return data.status;
};

/**
 * Cancels executions that are still running, and waits for them to stop, so what they used is
 * final when it is read and none of them keeps spending after the question has moved on.
 * Returns the last status seen of each.
 */
export const cancelExecutions = async ({
  kbnClient,
  ids,
  log,
  waitMs = CANCEL_WAIT_MS,
  pollMs = CANCEL_POLL_INTERVAL_MS,
  sleep: waitFor = sleep,
}: {
  kbnClient: DreamingKbnClient;
  ids: readonly string[];
  log: ToolingLog;
  waitMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<Map<string, string | undefined>> => {
  const statuses = new Map<string, string | undefined>();
  const results = await Promise.allSettled(
    ids.map((id) =>
      kbnClient.request({
        method: 'POST',
        path: `${EXECUTION_PATH}/${id}/cancel`,
        headers: EXECUTION_HEADERS,
      })
    )
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      log.warning(
        `Could not cancel dreaming execution ${ids[index]}: ${boundedMessage(result.reason)}`
      );
    }
  });

  const deadline = Date.now() + waitMs;
  let running = [...ids];
  while (running.length > 0 && Date.now() < deadline) {
    for (const id of running) {
      statuses.set(id, await executionStatus(kbnClient, id));
    }
    running = running.filter((id) => !TERMINAL_STATUSES.has(statuses.get(id) ?? ''));
    if (running.length > 0) {
      await waitFor(pollMs);
    }
  }
  return statuses;
};

/**
 * An answer round as one entry to price. It is many calls, and the largest prompt is the last one,
 * as the context grows, so that picks the tier. That is exact when the last call is under a tier's
 * threshold, and a slight overestimate when it is over.
 */
const answerCall = (model: string, { tokens, lastCallInputTokens }: Answer): SpendCall => ({
  model,
  tokens,
  promptTokens: lastCallInputTokens,
});

const createExampleTask = ({
  kbnClient,
  esClient,
  connectorId,
  modelId,
  history,
  ids: { aiIndexId, backingIndex, sessionPrefix, answerAgentId },
  dreamingTemplate,
  prices,
  takeRetry,
  log,
}: {
  /** Scoped to the question's space. */
  kbnClient: DreamingKbnClient;
  esClient: Client;
  connectorId: string;
  /** The model the answer agent runs with, which prices its tokens. */
  modelId: string;
  history: LongMemEvalHistory;
  ids: DreamingEventsIds;
  /** What the product's setup flow would save for this kind of AI index. */
  dreamingTemplate: ResolvedDreamingTemplate;
  /** The table every token of the run is priced with. */
  prices: EisModelPrices;
  takeRetry: TakeRetry;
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
      throw new TransientRunError(`Only ${visible} of ${eventCount} events became visible`);
    }
  };

  const runDreaming = async (): Promise<{ status: string | undefined; timedOut: boolean }> => {
    const { data: run } = await kbnClient.request<{
      executions: Array<{ workflow_id: string; execution_id: string }>;
    }>({ method: 'POST', path: `${dreamingPath(aiIndexId)}/run`, headers: INTERNAL_HEADERS });
    const transcriptExecution = findTranscriptExecution(run.executions);

    const executionIds = run.executions.map(({ execution_id: id }) => id);
    const deadline = Date.now() + DREAMING_TIMEOUT_MS;
    const statuses = new Map<string, string | undefined>();
    let pending = new Set(executionIds);
    while (pending.size > 0 && Date.now() < deadline) {
      for (const id of pending) {
        statuses.set(id, await executionStatus(kbnClient, id));
      }
      pending = new Set(
        executionIds.filter((id) => !TERMINAL_STATUSES.has(statuses.get(id) ?? ''))
      );
      if (pending.size > 0) {
        await sleep(POLL_INTERVAL_MS);
      }
    }
    // What is still running is stopped, so a retry does not start dreaming a second time while the
    // first keeps spending.
    // Only the transcript dreaming being stuck is a timeout. Another workflow that hangs is stopped
    // all the same, but does not fail a question whose transcript dreaming finished.
    const timedOut = pending.has(transcriptExecution.execution_id);
    if (pending.size > 0) {
      log.warning(`Dreaming did not finish in ${DREAMING_TIMEOUT_MS / 60_000} minutes; cancelling`);
      const stopped = await cancelExecutions({ kbnClient, ids: [...pending], log });
      stopped.forEach((status, id) => statuses.set(id, status));
    }
    log.info(`Dreaming executions: ${JSON.stringify(Object.fromEntries(statuses))}`);
    // Another workflow of the run can end cancelled, so only the transcript dreaming is judged.
    return { status: statuses.get(transcriptExecution.execution_id), timedOut };
  };

  return async ({ input }) => {
    let dreamingSpendSoFar: StageSpend | undefined;
    const asked = readQuestion(input);
    if ('problem' in asked) {
      return {
        finalResponse: null,
        taskStatus: 'error',
        errorMessage: asked.problem,
        retryable: false,
      };
    }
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
          settle_minutes: SETTLE_MINUTES,
          ...dreamingTemplate.config,
        },
      });

      const eventCount = await saveHistory();
      log.info(`Saved ${eventCount} events in ${history.sessions.length} sessions`);
      await waitUntilVisible(eventCount);
      // Dreaming reads only events that have settled for the configured minute.
      await sleep(SETTLE_WAIT_MS);

      const startedAt = Date.now();
      const { status: transcriptStatus, timedOut } = await runDreaming();
      const dreamingDurationMs = Date.now() - startedAt;
      const knowledge = await readKnowledge({ esClient, backingIndex, sessionPrefix });
      // Before dreaming is disabled, which deletes its workflows.
      const dreamingUsage = await collectDreamingUsage({ kbnClient, aiIndexId });
      const measuredSpend = buildStageSpend(
        dreamingUsage.calls.map((step) => ({ model: step.connectorId, tokens: step.tokens })),
        prices.prices
      );
      // A cost read from a partial picture is unknown, not the figure it adds up to.
      const noUsage = dreamingUsage.executionsWithUsage === 0;
      const dreamingSpend =
        timedOut || !dreamingUsage.complete || noUsage
          ? { ...measuredSpend, costUsd: null }
          : measuredSpend;
      dreamingSpendSoFar = dreamingSpend;
      if (!dreamingUsage.complete || noUsage) {
        log.warning(
          noUsage
            ? 'Dreaming recorded no usage, so its cost is unknown, not zero'
            : 'Dreaming usage may be incomplete: the walk of executions stopped early, so the cost is unknown'
        );
      }
      log.info(
        `Dreaming used ${dreamingSpend.inputTokens} input and ${dreamingSpend.outputTokens} output tokens in ${dreamingUsage.executionsWithUsage} of ${dreamingUsage.executions} executions`
      );

      if (transcriptStatus !== 'completed') {
        return {
          finalResponse: null,
          taskStatus: 'error',
          errorMessage: timedOut
            ? `Transcript dreaming did not finish in ${DREAMING_TIMEOUT_MS / 60_000} minutes and was cancelled`
            : `Transcript dreaming ended ${transcriptStatus}`,
          dreamingSpend,
          retryable: true,
        };
      }

      await createAnswerAgent({ kbnClient, agentId: answerAgentId, aiIndexId });
      const { answer, discarded } = await askUntilRecalled({
        takeRetry,
        ask: () =>
          askQuestion({
            kbnClient,
            agentId: answerAgentId,
            connectorId,
            question: asked.question,
            questionDate: asked.questionDate,
          }),
      });
      const discardedAnswerCostUsd = sumCosts(
        discarded.map(
          (earlier) => buildStageSpend([answerCall(modelId, earlier)], prices.prices).costUsd
        )
      );
      if (lostItsMemory(answer)) {
        // The answer says nothing about the memory, so it must not pass for one that does.
        return {
          finalResponse: null,
          taskStatus: 'error',
          errorMessage: `Recall failed in each of ${discarded.length + 1} answer attempts`,
          dreamingSpend,
          discardedAnswerCostUsd,
        };
      }
      const answeringSpend = buildStageSpend([answerCall(modelId, answer)], prices.prices);
      if (answer.flaggedIndexReads.length > 0) {
        log.warning(
          `The answering agent was pointed at indices it should not answer from: ${answer.flaggedIndexReads.join(', ')}`
        );
      }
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
        discardedAnswerCostUsd,
        recalledItemIds: answer.recalledItemIds,
        answeringCalls: {
          llmCalls: answer.llmCalls,
          toolCalls: answer.toolCalls.length,
          lastCallInputTokens: answer.lastCallInputTokens,
          recallCalls: answer.recallCalls,
          recallErrors: answer.recallErrors,
          recallEmpty: answer.recallEmpty,
          answeredWithoutMemory: answeredWithoutMemory(answer),
          toolsCalled: [...new Set(answer.toolCalls)],
          flaggedIndexReads: answer.flaggedIndexReads,
          looksLikeRefusal: looksLikeRefusal(answer.message),
          asks: discarded.length + 1,
        },
        priceTableVersion: prices.version,
        priceSource: prices.source,
        sessionCount: history.sessions.length,
        eventCount,
        historyYears: historyYearsOf(history.sessions),
        currentYear: String(new Date().getUTCFullYear()),
        transcriptStatus,
        dreamingDurationMs,
        dreamingTemplate: { id: dreamingTemplate.id, configHash: dreamingTemplate.configHash },
        knowledge,
      };
    } catch (error) {
      return {
        finalResponse: null,
        taskStatus: 'error',
        errorMessage: boundedMessage(error),
        retryable: isTransientError(error),
        // What dreaming already cost is spent, whatever fails after it.
        ...(dreamingSpendSoFar && { dreamingSpend: dreamingSpendSoFar }),
      };
    }
  };
};

const isNotFound = (reason: unknown): boolean =>
  reason instanceof Error && 'status' in reason && reason.status === 404;

/**
 * Removes what one question created. Each step is tried on its own, since a run may stop part way,
 * and the space goes last, because the agent and the AI index live in it.
 * What is already gone is not a failure, so a second pass over a question stays quiet.
 */
export const cleanupDreamingEventsExample = async ({
  kbnClient,
  esClient,
  ids: { spaceId, aiIndexId, backingIndex, answerAgentId },
  log,
}: {
  kbnClient: DreamingKbnClient & Pick<DreamingSpaceClient, 'spaces'>;
  esClient: Client;
  ids: DreamingEventsIds;
  log: ToolingLog;
}): Promise<void> => {
  const scoped = inSpace(kbnClient, spaceId);
  const results = await Promise.allSettled([
    deleteAnswerAgent({ kbnClient: scoped, agentId: answerAgentId }),
    scoped.request({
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
  const [spaceResult] = await Promise.allSettled([kbnClient.spaces.delete(spaceId)]);
  for (const result of [...results, spaceResult]) {
    if (result.status === 'rejected' && !isNotFound(result.reason)) {
      log.warning(`Dreaming cleanup step failed for ${aiIndexId}: ${String(result.reason)}`);
    }
  }
};

/** One attempt at a question, then cleanup of everything the attempt created. */
const runAttempt = async ({
  kbnClient,
  example,
  history,
  ids,
  ...exampleOptions
}: {
  kbnClient: DreamingKbnClient & DreamingSpaceClient;
  esClient: Client;
  connectorId: string;
  modelId: string;
  example: DreamingEventsExample;
  history: LongMemEvalHistory;
  ids: DreamingEventsIds;
  dreamingTemplate: ResolvedDreamingTemplate;
  prices: EisModelPrices;
  takeRetry: TakeRetry;
  log: ToolingLog;
}): Promise<DreamingEventsOutput> => {
  try {
    await kbnClient.spaces.create({ id: ids.spaceId, name: `LongMemEval ${example.id}` });
    // A stack that already forces the setting on refuses the change, and that is fine.
    await kbnClient.uiSettings
      .update({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true }, { space: ids.spaceId })
      .catch((error) =>
        exampleOptions.log.warning(
          `Could not enable Context Engine in ${ids.spaceId}: ${String(error)}`
        )
      );
    await kbnClient.uiSettings.waitForEventualCacheRefresh();
    return await createExampleTask({
      ...exampleOptions,
      kbnClient: inSpace(kbnClient, ids.spaceId),
      history,
      ids,
    })(example);
  } catch (error) {
    return {
      finalResponse: null,
      taskStatus: 'error',
      errorMessage: boundedMessage(error),
      retryable: isTransientError(error),
    };
  } finally {
    await cleanupDreamingEventsExample({ ...exampleOptions, kbnClient, ids });
  }
};

/** What costs add up to, `null` when any could not be priced, and nothing counting as nothing. */
const sumCosts = (costs: ReadonlyArray<number | null | undefined>): number | null =>
  costs.some((cost) => cost === null)
    ? null
    : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);

/** What the failed attempts cost, as far as it could be measured. `null` when any was unpriced. */
export const discardedCostUsd = (failed: readonly DreamingEventsOutput[]): number | null =>
  sumCosts([
    ...failed.map(({ dreamingSpend }) => dreamingSpend?.costUsd),
    ...failed.map(({ discardedAnswerCostUsd }) => discardedAnswerCostUsd),
  ]);

/**
 * Runs a question again after a failure that is not the code's, if the run's retry budget allows
 * it, and the question has attempts left. Only the last attempt is returned, so only its spend is
 * scored. What the others cost is kept apart.
 */
export const runWithRetries = async ({
  run,
  takeRetry,
  maxAttempts = MAX_ATTEMPTS,
  onAttempt,
  onRetry,
  sleep: waitFor = sleep,
}: {
  run: (attempt: number) => Promise<DreamingEventsOutput>;
  takeRetry: TakeRetry;
  maxAttempts?: number;
  /** Called with how each attempt ended, before the next is decided. */
  onAttempt?: (output: DreamingEventsOutput) => void;
  onRetry?: (attempt: number, failed: DreamingEventsOutput) => void;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<DreamingEventsOutput> => {
  const failed: DreamingEventsOutput[] = [];
  for (let attempt = 0; ; attempt++) {
    const output = await run(attempt);
    onAttempt?.(output);
    const wanted =
      output.taskStatus !== 'ok' && output.retryable === true && attempt + 1 < maxAttempts;
    const grant = wanted ? takeRetry(output.errorMessage ?? 'failed') : undefined;
    if (!grant) {
      return {
        ...output,
        attempts: attempt + 1,
        ...(wanted && { retryDenied: true }),
        discardedCostUsd: sumCosts([discardedCostUsd(failed), output.discardedAnswerCostUsd]),
      };
    }
    onRetry?.(attempt, output);
    failed.push(output);
    await waitFor(grant.waitMs);
  }
};

/** Builds the task of the experiment: each example is one question, run in a space of its own. */
export const createDreamingEventsTask = ({
  kbnClient,
  histories,
  runId,
  guard,
  ...exampleOptions
}: {
  kbnClient: DreamingKbnClient & DreamingSpaceClient;
  esClient: Client;
  connectorId: string;
  modelId: string;
  histories: ReadonlyMap<string, LongMemEvalHistory>;
  dreamingTemplate: ResolvedDreamingTemplate;
  prices: EisModelPrices;
  runId: string;
  /** The run's one guard, shared by every question: its retry budget and its stop. */
  guard: RunGuard;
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
    const stopReason = guard.stopReason();
    if (stopReason) {
      return {
        finalResponse: null,
        taskStatus: 'error',
        errorMessage: `Skipped, the run stopped because ${stopReason}`,
        skipped: true,
      };
    }
    return runWithRetries({
      takeRetry: guard.takeRetry,
      run: (attempt) =>
        runAttempt({
          ...exampleOptions,
          takeRetry: guard.takeRetry,
          kbnClient,
          example,
          history,
          ids: dreamingEventsIds(runId, example.id, attempt),
        }),
      onAttempt: ({ taskStatus, errorMessage }) =>
        guard.recordAttempt({ ok: taskStatus === 'ok', reason: errorMessage }),
      onRetry: (attempt, { errorMessage }) =>
        exampleOptions.log.warning(
          `${example.id}: attempt ${attempt + 1} failed (${errorMessage}), trying again in a new space`
        ),
    });
  };
};
