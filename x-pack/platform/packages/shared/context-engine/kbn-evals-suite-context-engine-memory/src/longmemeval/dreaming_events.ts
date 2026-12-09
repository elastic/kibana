/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import {
  DREAMING_EVENTS_COUNT_EVALUATOR,
  DREAMING_EVENTS_CURRENT_YEAR_SHARE_EVALUATOR,
  DREAMING_EVENTS_DATASET_NAME,
  DREAMING_EVENTS_DATED_SHARE_EVALUATOR,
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
  priceTableVersion?: string;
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
    'Spike: one LongMemEval-S history saved as session events dated by session, dreamed, then asked. Scores the dates in the knowledge, the answer, and what dreaming and answering cost.',
});

const shareOf = (count: number, total: number): number => (total === 0 ? 0 : count / total);

const mentionsAny = (content: string, years: readonly string[]): boolean =>
  years.some((year) => content.includes(year));

type DreamingEventsEvaluator = Evaluator<DreamingEventsExample, DreamingEventsOutput>;

/** Higher is better: knowledge dated from the history can only come from `occurred_at`. */
export const createDatedShareEvaluator = (): DreamingEventsEvaluator => ({
  name: DREAMING_EVENTS_DATED_SHARE_EVALUATOR,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const { knowledge = [], historyYears = [] } = output;
    if (output.taskStatus !== 'ok' || knowledge.length === 0) {
      return { score: null, label: 'unavailable' };
    }
    const dated = knowledge.filter(({ content }) => mentionsAny(content, historyYears)).length;
    return { score: shareOf(dated, knowledge.length), label: `${dated}/${knowledge.length}` };
  },
});

/** Lower is better: a date worked out from today. Not scored when the history has today's year. */
export const createCurrentYearShareEvaluator = (): DreamingEventsEvaluator => ({
  name: DREAMING_EVENTS_CURRENT_YEAR_SHARE_EVALUATOR,
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output }) => {
    const { knowledge = [], historyYears = [], currentYear = '' } = output;
    if (
      output.taskStatus !== 'ok' ||
      knowledge.length === 0 ||
      historyYears.includes(currentYear)
    ) {
      return { score: null, label: 'unavailable' };
    }
    const leaked = knowledge.filter(({ content }) => content.includes(currentYear)).length;
    return { score: shareOf(leaked, knowledge.length), label: `${leaked}/${knowledge.length}` };
  },
});

/** Informational: how much knowledge the run produced. */
export const createKnowledgeCountEvaluator = (): DreamingEventsEvaluator => ({
  name: DREAMING_EVENTS_COUNT_EVALUATOR,
  kind: 'CODE',
  direction: 'neutral',
  evaluate: async ({ output }) =>
    output.taskStatus === 'ok'
      ? { score: output.knowledge?.length ?? 0 }
      : { score: null, label: 'unavailable' },
});

const createSpendEvaluator = ({
  name,
  pick,
}: {
  name: string;
  pick: (output: DreamingEventsOutput) => number | null | undefined;
}): DreamingEventsEvaluator => ({
  name,
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output }) => {
    const value = output.taskStatus === 'ok' ? pick(output) : undefined;
    return typeof value === 'number' ? { score: value } : { score: null, label: 'unavailable' };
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

/** Tokens and cost of each stage, lower is better, so a run that costs more shows as worse. */
export const createSpendEvaluators = (): DreamingEventsEvaluator[] => [
  createSpendEvaluator({
    name: 'dreaming-input-tokens',
    pick: (o) => o.dreamingSpend?.inputTokens,
  }),
  createSpendEvaluator({
    name: 'dreaming-output-tokens',
    pick: (o) => o.dreamingSpend?.outputTokens,
  }),
  createSpendEvaluator({ name: 'dreaming-cost-usd', pick: (o) => o.dreamingSpend?.costUsd }),
  createSpendEvaluator({
    name: 'answering-input-tokens',
    pick: (o) => o.answeringSpend?.inputTokens,
  }),
  createSpendEvaluator({
    name: 'answering-output-tokens',
    pick: (o) => o.answeringSpend?.outputTokens,
  }),
  createSpendEvaluator({ name: 'answering-cost-usd', pick: (o) => o.answeringSpend?.costUsd }),
  createSpendEvaluator({ name: DREAMING_EVENTS_TOTAL_COST_EVALUATOR, pick: totalCostUsd }),
];

export const createDreamingEventsEvaluators = (): DreamingEventsEvaluator[] => [
  createDatedShareEvaluator(),
  createCurrentYearShareEvaluator(),
  createKnowledgeCountEvaluator(),
  ...createSpendEvaluators(),
];
