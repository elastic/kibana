/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationResult } from '@kbn/evals';
import { estimateCostUsd, getModelPrice, PRICE_TABLE_VERSION } from '@kbn/evals';
import type {
  DeciderId,
  DeciderResult,
  Intent,
  IntentRoutingEvaluator,
  IntentRoutingTaskOutput,
} from './types';
import { DECIDER_IDS } from './types';

const routeFailed = ({ error }: IntentRoutingTaskOutput): EvaluationResult => ({
  score: null,
  explanation: `The classify route failed: ${error}`,
});

/** 1 when the routed intent matches the label. */
export const intentAccuracyEvaluator: IntentRoutingEvaluator = {
  name: 'intent_accuracy',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const { decision } = output;
    if (!decision) return routeFailed(output);
    return {
      score: decision.intent === expected?.intent ? 1 : 0,
      explanation: `Routed to ${decision.intent} by ${decision.decidedBy}, labeled ${expected?.intent}.`,
    };
  },
};

/**
 * Scored on investigation requests only, so its mean is recall: an investigation routed to an ask
 * is the costly error.
 */
export const investigateRecallEvaluator: IntentRoutingEvaluator = {
  name: 'investigate_recall',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    if (expected?.intent !== 'investigate') {
      return { score: null, explanation: 'Not an investigation request.' };
    }
    const { decision } = output;
    if (!decision) return routeFailed(output);
    return { score: decision.intent === 'investigate' ? 1 : 0 };
  },
};

/** Scored on mentions routed to an investigation only, so its mean is precision. */
export const investigatePrecisionEvaluator: IntentRoutingEvaluator = {
  name: 'investigate_precision',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const { decision } = output;
    if (!decision) return routeFailed(output);
    if (decision.intent !== 'investigate') {
      return { score: null, explanation: 'Not routed to an investigation.' };
    }
    return { score: expected?.intent === 'investigate' ? 1 : 0 };
  },
};

/** Whether `stage` decided, so its mean is how often that stage settles a mention. */
const createDecidedByEvaluator = (stage: DeciderId | 'fallback'): IntentRoutingEvaluator => ({
  name: `decided_by_${stage}`,
  kind: 'CODE',
  direction: stage === 'fallback' ? 'minimize' : 'neutral',
  evaluate: async ({ output }) => {
    const { decision, strategies } = output;
    if (!decision) return routeFailed(output);
    if (stage !== 'fallback' && !strategies.includes(stage)) {
      return { score: null, explanation: `${stage} is not in this variant.` };
    }
    return { score: decision.decidedBy === stage ? 1 : 0 };
  },
});

export const latencyEvaluator: IntentRoutingEvaluator = {
  name: 'routing_latency_ms',
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output }) => {
    const { decision } = output;
    if (!decision) return routeFailed(output);
    return { score: decision.latencyMs };
  },
};

/**
 * USD spent on chat-model calls for one mention, from the stages that report token usage.
 * Undefined when a model that was called has no list price.
 */
export const llmCostUsd = (stages: DeciderResult[]): number | undefined => {
  let total = 0;
  for (const { model, usage } of stages) {
    if (!usage?.inputTokens) continue;
    const price = getModelPrice(model);
    if (!price) return undefined;
    total += estimateCostUsd(
      {
        inputTokens: usage.inputTokens,
        cachedTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: usage.outputTokens ?? 0,
      },
      price
    );
  }
  return total;
};

// A stage that abstained as unavailable made no call.
const countCalls = (stages: DeciderResult[], decider: DeciderId) =>
  stages.filter((stage) => stage.decider === decider && stage.error !== 'unavailable').length;

/**
 * The decision and embedding endpoints report no token usage, so they are counted per call in the
 * metadata; the score prices the chat-model calls.
 */
export const routingCostEvaluator: IntentRoutingEvaluator = {
  name: 'routing_llm_cost_usd',
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output }) => {
    const { decision } = output;
    if (!decision) return routeFailed(output);
    const { stages } = decision;
    const metadata = {
      vector_calls: countCalls(stages, 'vector'),
      decision_calls: countCalls(stages, 'decision'),
      llm_calls: countCalls(stages, 'llm'),
      price_table_version: PRICE_TABLE_VERSION,
    };
    const cost = llmCostUsd(stages);
    if (cost === undefined) {
      const models = stages.flatMap(({ model }) => (model ? [model] : []));
      return { score: null, explanation: `No list price for ${models.join(', ')}.`, metadata };
    }
    return { score: cost, metadata };
  },
};

export const intentRoutingEvaluators: IntentRoutingEvaluator[] = [
  intentAccuracyEvaluator,
  investigateRecallEvaluator,
  investigatePrecisionEvaluator,
  ...DECIDER_IDS.map(createDecidedByEvaluator),
  createDecidedByEvaluator('fallback'),
  latencyEvaluator,
  routingCostEvaluator,
];

const percentile = (sorted: number[], p: number): number =>
  sorted.length === 0 ? 0 : sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];

const ratio = (numerator: number, denominator: number): number | null =>
  denominator === 0 ? null : Math.round((numerator / denominator) * 1000) / 1000;

export interface VariantSummary {
  strategies: string;
  runs: number;
  failed: number;
  accuracy: number | null;
  investigate_precision: number | null;
  investigate_recall: number | null;
  fallback_rate: number | null;
  latency_p50_ms: number;
  latency_p95_ms: number;
  /** Null when a called model has no list price. */
  llm_cost_per_1k_usd: number | null;
}

/** One row of the comparison table the spec logs for each strategy variant. */
export const summarizeVariant = (
  strategies: DeciderId[],
  runs: Array<{ output: IntentRoutingTaskOutput; expected: Intent | undefined }>
): VariantSummary => {
  const decided = runs.flatMap(({ output: { decision }, expected }) =>
    decision ? [{ decision, expected }] : []
  );
  const count = (predicate: (run: (typeof decided)[number]) => boolean) =>
    decided.filter(predicate).length;
  const latencies = decided.map(({ decision }) => decision.latencyMs).sort((a, b) => a - b);
  const costs = decided.map(({ decision }) => llmCostUsd(decision.stages));
  const totalCost = costs.every((cost): cost is number => cost !== undefined)
    ? costs.reduce((sum, cost) => sum + cost, 0)
    : undefined;

  return {
    strategies: strategies.join('+'),
    runs: runs.length,
    failed: runs.length - decided.length,
    accuracy: ratio(
      count(({ decision, expected }) => decision.intent === expected),
      decided.length
    ),
    investigate_precision: ratio(
      count(
        ({ decision, expected }) => decision.intent === 'investigate' && expected === 'investigate'
      ),
      count(({ decision }) => decision.intent === 'investigate')
    ),
    investigate_recall: ratio(
      count(
        ({ decision, expected }) => decision.intent === 'investigate' && expected === 'investigate'
      ),
      count(({ expected }) => expected === 'investigate')
    ),
    fallback_rate: ratio(
      count(({ decision }) => decision.decidedBy === 'fallback'),
      decided.length
    ),
    latency_p50_ms: percentile(latencies, 0.5),
    latency_p95_ms: percentile(latencies, 0.95),
    llm_cost_per_1k_usd:
      totalCost === undefined || decided.length === 0
        ? null
        : Math.round((totalCost / decided.length) * 1000 * 10_000) / 10_000,
  };
};
