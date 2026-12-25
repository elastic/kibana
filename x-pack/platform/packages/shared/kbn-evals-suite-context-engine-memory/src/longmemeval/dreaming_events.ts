/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import {
  DREAMING_EVENTS_ANSWERING_COST_EVALUATOR,
  DREAMING_EVENTS_ARM_ID,
  DREAMING_EVENTS_SUITE_VERSION,
  dreamingEventsDatasetName,
  DREAMING_EVENTS_DREAMING_COST_EVALUATOR,
  DREAMING_EVENTS_EVIDENCE_RECALLED_EVALUATOR,
  DREAMING_EVENTS_EVIDENCE_RETENTION_EVALUATOR,
  DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
} from './constants';
import type {
  LongMemEvalExample,
  LongMemEvalHistorySession,
  LongMemEvalSuiteData,
} from './dataset';
import type { StageSpend } from './spend';
import type { LongMemEvalTaskOutput } from './task';

const SECONDS_BETWEEN_EVENTS = 5;

/** One knowledge indicator dreaming wrote, reduced to what the evaluators read. */
export interface DreamingKnowledge {
  id?: string;
  type?: string;
  content: string;
  /** The history sessions this item says it was derived from, as the loader names them. */
  citedSessionIds?: string[];
}

/** The direct-index task output, so its answer judge reads it, plus what dreaming wrote and what each stage cost. */
export interface DreamingEventsOutput extends LongMemEvalTaskOutput {
  sessionCount?: number;
  eventCount?: number;
  /** The years of the history's session dates. Only `occurred_at` can tell the model these. */
  historyYears?: string[];
  currentYear?: string;
  transcriptStatus?: string;
  dreamingDurationMs?: number;
  /** The dreaming template the run used, and a hash of its config, so a change can be told apart. */
  dreamingTemplate?: { id: string; configHash: string };
  knowledge?: DreamingKnowledge[];
  /** The ids of the AI index items the answer round's recall calls returned. */
  recalledItemIds?: string[];
  dreamingSpend?: StageSpend;
  answeringSpend?: StageSpend;
  /** What the answer round did, to tell a larger context from more calls when its cost differs. */
  answeringCalls?: {
    llmCalls?: number;
    toolCalls: number;
    lastCallInputTokens?: number;
    recallCalls: number;
    recallErrors: number;
    recallEmpty: number;
    /** No recall call, or every one failed or found nothing. */
    answeredWithoutMemory: boolean;
    toolsCalled: string[];
    /** The raw session events or evaluation indices a data tool was pointed at, if any. */
    flaggedIndexReads: string[];
    /** A guess from the wording, see `looksLikeRefusal`. */
    looksLikeRefusal: boolean;
    /** How many times the question was asked, more than once when a round lost its memory. */
    asks: number;
  };
  /** What the answers asked again cost, the ones whose recall failed. */
  discardedAnswerCostUsd?: number | null;
  priceTableVersion?: string;
  /** Whether the prices came from the live catalog or the fallback snapshot. */
  priceSource?: 'catalog' | 'snapshot';
  /** Set on a failure that another attempt can get past, such as the embeddings service going down. */
  retryable?: boolean;
  attempts?: number;
  /** A retry was wanted, but the run's retry budget was spent. */
  retryDenied?: boolean;
  /** The run had stopped before this question started, so it was not run. */
  skipped?: boolean;
  /** What the attempts before the last one cost, `null` when any of it could not be priced. */
  discardedCostUsd?: number | null;
}

export type DreamingEventsExample = LongMemEvalExample;

/** A session event as `_save_event` takes it. */
export interface SessionEventBody {
  id: string;
  type: 'user' | 'assistant';
  turn_id: string;
  event_at: string;
  content: string;
}

/**
 * The events of one session, dated as the session was. The text carries no date, so the date
 * dreaming can use is `event_at`, which a turn passes on as `occurred_at`.
 */
export const toSessionEvents = ({
  sessionId,
  occurredAt,
  messages,
}: LongMemEvalHistorySession): SessionEventBody[] => {
  const start = Date.parse(`${occurredAt}:00.000Z`);
  return messages.map(({ role, content }, index) => ({
    id: `${sessionId}-m${index}`,
    type: role,
    turn_id: `${sessionId}-t${Math.floor(index / 2)}`,
    event_at: new Date(start + index * SECONDS_BETWEEN_EVENTS * 1000).toISOString(),
    content,
  }));
};

export const historyYearsOf = (sessions: readonly LongMemEvalHistorySession[]): string[] => [
  ...new Set(sessions.map(({ occurredAt }) => occurredAt.slice(0, 4))),
];

/** The suite's dataset, named by its size so each size keeps its own scores. */
export const toDreamingEventsDataset = ({
  dataset,
  size,
}: Pick<LongMemEvalSuiteData, 'dataset'> & { size: number }) => ({
  ...dataset,
  // The questions are built for the direct-index arm, so its labels are replaced with this arm's.
  examples: dataset.examples.map((example) => ({
    ...example,
    metadata: {
      ...example.metadata,
      armId: DREAMING_EVENTS_ARM_ID,
      suiteVersion: DREAMING_EVENTS_SUITE_VERSION,
      promptVersion: undefined,
      indexSchemaVersion: undefined,
    },
  })),
  name: dreamingEventsDatasetName(size),
  description:
    'One LongMemEval-S history saved as session events dated by session, dreamed, then asked. Scores the answer and what dreaming and answering cost, with the dates in the knowledge as detail.',
});

const shareOf = (count: number, total: number): number => (total === 0 ? 0 : count / total);

const mentionsAny = (content: string, years: readonly string[]): boolean =>
  years.some((year) => content.includes(year));

type DreamingEventsEvaluator = Evaluator<DreamingEventsExample, DreamingEventsOutput>;

/**
 * What dreaming wrote, kept beside the cost rather than as scores of their own. The share dated
 * from the history can only come from `occurred_at`. The share that names the current year is a date
 * worked out from today, and is left out when the history has today's year, as it cannot tell.
 */
const knowledgeDetails = ({
  knowledge = [],
  historyYears = [],
  currentYear = '',
}: DreamingEventsOutput) => ({
  knowledgeCount: knowledge.length,
  datedShare:
    knowledge.length === 0
      ? null
      : shareOf(
          knowledge.filter(({ content }) => mentionsAny(content, historyYears)).length,
          knowledge.length
        ),
  currentYearShare:
    knowledge.length === 0 || historyYears.includes(currentYear)
      ? null
      : shareOf(
          knowledge.filter(({ content }) => content.includes(currentYear)).length,
          knowledge.length
        ),
});

const stageDetails = ({
  inputTokens,
  outputTokens,
  cachedTokens,
  models,
  unpricedTokens,
}: StageSpend) => ({
  inputTokens,
  outputTokens,
  cachedTokens,
  models,
  unpricedTokens,
});

const createCostEvaluator = ({
  name,
  direction,
  pick,
  details,
}: {
  name: string;
  direction: DreamingEventsEvaluator['direction'];
  pick: (output: DreamingEventsOutput) => number | null | undefined;
  details: (output: DreamingEventsOutput) => Record<string, unknown>;
}): DreamingEventsEvaluator => ({
  name,
  kind: 'CODE',
  direction,
  evaluate: async ({ output }) => {
    if (output.taskStatus !== 'ok') {
      return { score: null, label: 'unavailable' };
    }
    const value = pick(output);
    const metadata = details(output);
    return typeof value === 'number'
      ? { score: value, metadata }
      : { score: null, label: 'unavailable', metadata };
  },
});

/** The total is only known when both stages could be priced. */
export const totalCostUsd = ({
  dreamingSpend,
  answeringSpend,
}: DreamingEventsOutput): number | null =>
  dreamingSpend?.costUsd != null && answeringSpend?.costUsd != null
    ? dreamingSpend.costUsd + answeringSpend.costUsd
    : null;

/**
 * The cost of each stage and of both. Only dreaming is the memory's to move, so it alone has a
 * direction, lower being better. The answering round is mostly the harness's, and the total is the
 * bill, so both are shown but never judged as a regression. The tokens, and what dreaming wrote,
 * are in the metadata of the stage they belong to.
 *
 * Each stage is named for who owns it. Dreaming is the memory's own spend. Answering is the Agent
 * Builder agent's round, so its prompt, tools and loop are the harness's, and the recall results it
 * reads are the memory's part of it, which are in its input tokens and not separated from them.
 */
export const createCostEvaluators = (): DreamingEventsEvaluator[] => [
  createCostEvaluator({
    name: DREAMING_EVENTS_DREAMING_COST_EVALUATOR,
    direction: 'minimize',
    pick: (output) => output.dreamingSpend?.costUsd,
    details: (output) => ({
      component: 'memory',
      ...(output.dreamingSpend ? stageDetails(output.dreamingSpend) : {}),
      ...knowledgeDetails(output),
      dreamingDurationMs: output.dreamingDurationMs,
      dreamingTemplateId: output.dreamingTemplate?.id,
      dreamingConfigHash: output.dreamingTemplate?.configHash,
    }),
  }),
  createCostEvaluator({
    name: DREAMING_EVENTS_ANSWERING_COST_EVALUATOR,
    direction: 'neutral',
    pick: (output) => output.answeringSpend?.costUsd,
    details: ({ answeringSpend, answeringCalls, traceId, answerDurationMs }) => ({
      component: 'agent_builder',
      ...(answeringSpend ? stageDetails(answeringSpend) : {}),
      ...answeringCalls,
      answerLatencyMs: answerDurationMs,
      traceId,
    }),
  }),
  createCostEvaluator({
    name: DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
    direction: 'neutral',
    pick: totalCostUsd,
    details: ({ priceTableVersion, priceSource, attempts, discardedCostUsd }) => ({
      priceTableVersion,
      priceSource,
      attempts,
      discardedCostUsd,
    }),
  }),
];

const SESSION_URI_PREFIX = 'session://';

/**
 * The history sessions a knowledge item cites, from its `session://<session>/<turn>` references.
 * Events are saved with the question's session prefix in front of the loader's id, which is taken
 * off here, so the ids match the loader's. References to anything else are left out.
 */
export const citedSessionIdsOf = (
  references: ReadonlyArray<{ uri?: string }> | undefined,
  sessionPrefix: string
): string[] => [
  ...new Set(
    (references ?? []).flatMap(({ uri }) => {
      if (!uri?.startsWith(SESSION_URI_PREFIX)) {
        return [];
      }
      const [session] = uri.slice(SESSION_URI_PREFIX.length).split('/');
      return session.startsWith(sessionPrefix) ? [session.slice(sessionPrefix.length)] : [];
    })
  ),
];

const unavailable = { score: null, label: 'unavailable' } as const;

/** What the evidence scores need: the sessions that hold the answer, and a question that has them. */
const evidenceSessionsOf = ({
  evidenceSessionIds,
  abstention,
}: DreamingEventsExample['metadata']): string[] => (abstention ? [] : evidenceSessionIds);

/**
 * Higher is better: the share of the evidence sessions that at least one knowledge item cites. If
 * none does, dreaming dropped what the answer needs, and nothing after it can bring it back. The
 * citations are the model's own, so this is what dreaming claims it kept, not proof the fact
 * survived, and it says nothing of noise: citing every session would score 1.
 */
export const createEvidenceRetentionEvaluator = (): DreamingEventsEvaluator => ({
  name: DREAMING_EVENTS_EVIDENCE_RETENTION_EVALUATOR,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const evidence = evidenceSessionsOf(metadata);
    if (output.taskStatus !== 'ok' || evidence.length === 0) {
      return unavailable;
    }
    const knowledge = output.knowledge ?? [];
    const cited = new Set(knowledge.flatMap(({ citedSessionIds = [] }) => citedSessionIds));
    const kept = evidence.filter((id) => cited.has(id)).length;
    return {
      score: kept / evidence.length,
      metadata: { evidenceSessions: evidence.length, kept, knowledgeItems: knowledge.length },
    };
  },
});

/**
 * Higher is better: the share of the evidence sessions cited by a knowledge item that the agent's
 * recall calls returned. It is the part of the retained evidence that reached the agent, so a gap
 * to the retention score is recall losing it, and a gap to a right answer is the agent.
 */
export const createEvidenceRecalledEvaluator = (): DreamingEventsEvaluator => ({
  name: DREAMING_EVENTS_EVIDENCE_RECALLED_EVALUATOR,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const evidence = evidenceSessionsOf(metadata);
    if (output.taskStatus !== 'ok' || evidence.length === 0 || !output.recalledItemIds) {
      return unavailable;
    }
    const recalled = new Set(output.recalledItemIds);
    const reachedSessions = new Set(
      (output.knowledge ?? [])
        .filter(({ id }) => id !== undefined && recalled.has(id))
        .flatMap(({ citedSessionIds = [] }) => citedSessionIds)
    );
    const reached = evidence.filter((id) => reachedSessions.has(id)).length;
    return {
      score: reached / evidence.length,
      metadata: { evidenceSessions: evidence.length, reached, recalledItems: recalled.size },
    };
  },
});

export const createDreamingEventsEvaluators = (): DreamingEventsEvaluator[] => [
  ...createCostEvaluators(),
  createEvidenceRetentionEvaluator(),
  createEvidenceRecalledEvaluator(),
];
