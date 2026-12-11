/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import {
  DREAMING_EVENTS_ANSWERING_COST_EVALUATOR,
  DREAMING_EVENTS_DATASET_NAME,
  DREAMING_EVENTS_DREAMING_COST_EVALUATOR,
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
  type?: string;
  content: string;
}

/** The POC task output, so its answer judge reads it, plus what dreaming wrote and what each stage cost. */
export interface DreamingEventsOutput extends LongMemEvalTaskOutput {
  sessionCount?: number;
  eventCount?: number;
  /** The years of the history's session dates. Only `occurred_at` can tell the model these. */
  historyYears?: string[];
  currentYear?: string;
  transcriptStatus?: string;
  dreamingDurationMs?: number;
  knowledge?: DreamingKnowledge[];
  dreamingSpend?: StageSpend;
  answeringSpend?: StageSpend;
  /** What the answer round did, to tell a larger context from more calls when its cost differs. */
  answeringCalls?: {
    llmCalls?: number;
    toolCalls: number;
    lastCallInputTokens?: number;
  };
  priceTableVersion?: string;
  /** Set on a failure that another attempt can get past, such as the embeddings service going down. */
  retryable?: boolean;
  attempts?: number;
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

/** The suite's one-question dataset, under the name of this spike so it keeps its own scores. */
export const toDreamingEventsDataset = ({ dataset }: Pick<LongMemEvalSuiteData, 'dataset'>) => ({
  ...dataset,
  name: DREAMING_EVENTS_DATASET_NAME,
  description:
    'Spike: one LongMemEval-S history saved as session events dated by session, dreamed, then asked. Scores the answer and what dreaming and answering cost, with the dates in the knowledge as detail.',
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
    }),
  }),
  createCostEvaluator({
    name: DREAMING_EVENTS_ANSWERING_COST_EVALUATOR,
    direction: 'neutral',
    pick: (output) => output.answeringSpend?.costUsd,
    details: ({ answeringSpend, answeringCalls, traceId }) => ({
      component: 'agent_builder',
      ...(answeringSpend ? stageDetails(answeringSpend) : {}),
      ...answeringCalls,
      traceId,
    }),
  }),
  createCostEvaluator({
    name: DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
    direction: 'neutral',
    pick: totalCostUsd,
    details: ({ priceTableVersion, attempts, discardedCostUsd }) => ({
      priceTableVersion,
      attempts,
      discardedCostUsd,
    }),
  }),
];

export const createDreamingEventsEvaluators = (): DreamingEventsEvaluator[] =>
  createCostEvaluators();
