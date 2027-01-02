/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pRetry from 'p-retry';
import type { EvaluatorDefinition, EvaluatorResult } from '../types';
import {
  createTraceAccessor,
  IncompleteTraceSearchError,
  type TraceAccessorWithSearch,
  type TraceSearchResult,
} from '../trace_accessor';
import { requireTrace } from './require_trace';

const getTraceMetricResult = async ({
  evaluatorName,
  traceId,
  resolveMetricValue,
  log,
}: {
  evaluatorName: string;
  traceId: string;
  resolveMetricValue: () => Promise<MetricReading>;
  log: Parameters<EvaluatorDefinition['evaluate']>[0]['log'];
}): Promise<EvaluatorResult> => {
  try {
    const { value: metricValue, hasRoot, unstable } = await resolveMetricValue();
    if (hasRoot === false || unstable) {
      return {
        scores: [
          { name: evaluatorName, score: metricValue ?? null, label: 'potentially_incomplete' },
        ],
      };
    }
    if (metricValue == null || !Number.isFinite(metricValue)) {
      throw new Error(
        `Metric value is not numeric for evaluator "${evaluatorName}" and trace "${traceId}"`
      );
    }

    return {
      scores: [
        {
          name: evaluatorName,
          score: metricValue,
        },
      ],
    };
  } catch (error) {
    log.warn(
      `Returning unavailable for evaluator "${evaluatorName}" on trace "${traceId}" due to missing/incomplete trace metrics`
    );
    log.debug(error);
    return {
      scores: [
        {
          name: evaluatorName,
          label: 'unavailable',
        },
      ],
    };
  }
};

interface MetricReading {
  value: number | null | undefined;
  hasRoot?: boolean;
  unstable?: boolean;
}

const roots = {
  filter: { bool: { must_not: [{ exists: { field: 'parent_span_id' } }] } },
};

const readLatency = async (accessor: TraceAccessorWithSearch): Promise<MetricReading> => {
  const { aggregations } = await accessor.runSearch<{
    roots: { doc_count: number };
    total_duration_ns: { value: number | null };
  }>('traces', {
    size: 0,
    requireComplete: true,
    filter: [{ type: 'exists', field: 'span_id' }],
    aggs: { roots, total_duration_ns: { max: { field: 'duration' } } },
  });
  const duration = aggregations?.total_duration_ns?.value;
  return {
    value: duration == null ? duration : duration / 1_000_000_000,
    hasRoot: Boolean(aggregations?.roots?.doc_count),
  };
};

interface TokenPage {
  roots?: { doc_count: number };
  spans: {
    after_key?: { span: string };
    buckets: Array<{ doc_count: number; tokens: { value: number | null } }>;
  };
}

const readTokens = async (
  accessor: TraceAccessorWithSearch,
  metric: string
): Promise<MetricReading> => {
  const field = `attributes.gen_ai.usage.${metric}`;
  const measured = { exists: { field } };
  let after: TokenPage['spans']['after_key'];
  let value: number | null = null;
  let hasRoot = false;
  let expected: number | undefined;
  let seen = 0;
  do {
    // Keep the filter stable so a newly indexed span behind the cursor invalidates the sum.
    const { aggregations, total }: TraceSearchResult<TokenPage> =
      await accessor.runSearch<TokenPage>('traces', {
        size: 0,
        requireComplete: true,
        filter: [{ type: 'exists', field: 'span_id' }],
        trackTotalHits: true,
        additionalFilter: { bool: { should: [measured, roots.filter] } },
        aggs: {
          ...(!after && { roots }),
          spans: {
            composite: {
              size: 1000,
              sources: [{ span: { terms: { field: 'span_id' } } }],
              after,
            },
            aggs: { tokens: { max: { field } } },
          },
        },
      });
    if (!aggregations?.spans) {
      throw new Error('Missing span aggregation');
    }
    if (!after) {
      hasRoot = Boolean(aggregations.roots?.doc_count);
      expected = total;
    } else if (expected !== total) {
      return { value: null, hasRoot: false };
    }
    for (const { tokens, doc_count: count } of aggregations.spans.buckets) {
      seen += count;
      if (tokens.value != null) {
        value = (value ?? 0) + tokens.value;
      }
    }
    after = seen === expected ? undefined : aggregations.spans.after_key;
  } while (after);
  return { value, hasRoot };
};

const evaluateSpanMetric =
  (
    name: string,
    read: (accessor: TraceAccessorWithSearch, metric: string) => Promise<MetricReading>
  ): EvaluatorDefinition['evaluate'] =>
  async ({ trace, log, traceShortfall }) => {
    const accessor = createTraceAccessor(requireTrace(trace, name));
    const retries = traceShortfall === 'no_root_span' ? 0 : 5;
    return getTraceMetricResult({
      evaluatorName: name,
      traceId: accessor.traceId,
      log,
      resolveMetricValue: () =>
        pRetry(
          async (attempt) => {
            const reading = await read(accessor, name).catch((error) => {
              if (
                error instanceof IncompleteTraceSearchError ||
                error?.name === 'ConnectionError' ||
                error?.name === 'TimeoutError' ||
                [408, 429, 500, 502, 503, 504].includes(error?.statusCode)
              ) {
                throw error;
              }
              throw new pRetry.AbortError(error);
            });
            if (traceShortfall === 'unstable') {
              return { ...reading, unstable: true };
            }
            if ((!reading.hasRoot || reading.value == null) && attempt <= retries) {
              throw new Error('Waiting for trace root and metric');
            }
            return reading;
          },
          { retries, minTimeout: 500, maxTimeout: 5000 }
        ),
    });
  };

export const latencyEvaluatorDef: EvaluatorDefinition = {
  name: 'latency',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description: 'Returns total trace latency in seconds.',
  evaluate: evaluateSpanMetric('latency', readLatency),
};

export const inputTokensEvaluatorDef: EvaluatorDefinition = {
  name: 'input_tokens',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description: 'Returns summed prompt/input token usage across the trace.',
  evaluate: evaluateSpanMetric('input_tokens', readTokens),
};

export const outputTokensEvaluatorDef: EvaluatorDefinition = {
  name: 'output_tokens',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description: 'Returns summed completion/output token usage across the trace.',
  evaluate: evaluateSpanMetric('output_tokens', readTokens),
};

export const toolCallsEvaluatorDef: EvaluatorDefinition = {
  name: 'tool_calls',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'neutral',
  description: 'Returns count of TOOL spans associated with the trace.',
  async evaluate({ trace, log }) {
    const accessor = createTraceAccessor(requireTrace(trace, 'tool_calls'));

    return getTraceMetricResult({
      evaluatorName: 'tool_calls',
      traceId: accessor.traceId,
      resolveMetricValue: async () => {
        const { aggregations } = await accessor.runSearch<{
          tool_calls?: { distinct_spans?: { value?: number } };
        }>('traces', {
          size: 0,
          aggs: {
            tool_calls: {
              filter: {
                term: {
                  'attributes.elastic.inference.span.kind': 'TOOL',
                },
              },
              aggs: {
                distinct_spans: {
                  cardinality: {
                    field: 'span_id',
                  },
                },
              },
            },
          },
        });

        return { value: aggregations?.tool_calls?.distinct_spans?.value };
      },
      log,
    });
  },
};

export { estimatedCostEvaluatorDef } from './estimated_cost';
