/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TraceRecallEvaluator } from './types';

export const LATENCY_BUDGET_MS = 20_000;

const countHits = (expected: string[], actual: string[]): number => {
  const wanted = new Set(expected);
  return new Set(actual).size === 0
    ? 0
    : [...new Set(actual)].filter((id) => wanted.has(id)).length;
};

export const recallEvaluator: TraceRecallEvaluator = {
  name: 'trace_recall',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const wanted = expected?.trace_ids ?? [];
    const hits = countHits(wanted, output.trace_ids);
    return {
      score: wanted.length === 0 ? null : hits / wanted.length,
      explanation: `Found ${hits} of ${wanted.length} expected trace(s).`,
      metadata: { hits, expected: wanted.length, returned: output.trace_ids.length },
    };
  },
};

export const precisionEvaluator: TraceRecallEvaluator = {
  name: 'trace_precision',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const hits = countHits(expected?.trace_ids ?? [], output.trace_ids);
    const returned = new Set(output.trace_ids).size;
    return {
      score: returned === 0 ? 0 : hits / returned,
      explanation: `${hits} of ${returned} returned trace(s) were expected.`,
    };
  },
};

export const latencyWithinBudgetEvaluator: TraceRecallEvaluator = {
  name: 'latency_within_20s',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => ({
    score: output.duration_ms <= LATENCY_BUDGET_MS ? 1 : 0,
    explanation: `The run took ${(output.duration_ms / 1000).toFixed(1)}s.`,
    metadata: { duration_ms: output.duration_ms, tool_calls: output.tool_calls },
  }),
};

export const createTraceRecallEvaluators = (): TraceRecallEvaluator[] => [
  recallEvaluator,
  precisionEvaluator,
  latencyWithinBudgetEvaluator,
];
