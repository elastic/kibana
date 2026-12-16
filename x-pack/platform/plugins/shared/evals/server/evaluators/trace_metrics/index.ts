/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import {
  EIS_MODEL_PRICES,
  getPriceTableVersion,
  PRICE_SNAPSHOT_DATE,
} from '@kbn/eis-model-pricing';
import {
  buildEstimatedCostQuery,
  ESTIMATED_COST_CACHE_READ_FIELD,
  ESTIMATED_COST_CACHE_WRITE_FIELD,
  parseEstimatedCostUsage,
  summarizeEstimatedCost,
  TRACES_INDEX_PATTERN,
  type EstimatedCostCacheColumns,
} from '@kbn/evals-common';
import type { EvaluatorDefinition, EvaluatorResult, TraceAccessor } from '../types';
import { createTraceAccessor } from '../trace_accessor';

/**
 * Throws, rather than reporting the metric unavailable, because a missing trace is a caller
 * error that no amount of waiting fixes.
 */
const requireTrace = (trace: TraceAccessor | undefined, evaluatorName: string): TraceAccessor => {
  if (!trace) {
    throw new Error(
      `Evaluator "${evaluatorName}" reads its metric from the trace, so it cannot grade in-memory evidence`
    );
  }
  return trace;
};

const getTraceMetricResult = async ({
  evaluatorName,
  traceId,
  resolveMetricValue,
  log,
}: {
  evaluatorName: string;
  traceId: string;
  resolveMetricValue: () => Promise<number | null | undefined>;
  log: Parameters<EvaluatorDefinition['evaluate']>[0]['log'];
}): Promise<EvaluatorResult> => {
  try {
    const metricValue = await resolveMetricValue();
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

export const latencyEvaluatorDef: EvaluatorDefinition = {
  name: 'latency',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description: 'Returns total trace latency in seconds.',
  async evaluate({ trace, log }) {
    const accessor = createTraceAccessor(requireTrace(trace, 'latency'));

    return getTraceMetricResult({
      evaluatorName: 'latency',
      traceId: accessor.traceId,
      resolveMetricValue: async () => {
        const { aggregations } = await accessor.runSearch<{
          total_duration_ns?: { value?: number | null };
        }>('traces', {
          size: 0,
          aggs: {
            total_duration_ns: {
              max: {
                field: 'duration',
              },
            },
          },
        });

        const totalDurationNs = aggregations?.total_duration_ns?.value;
        return totalDurationNs == null ? totalDurationNs : totalDurationNs / 1_000_000_000;
      },
      log,
    });
  },
};

export const inputTokensEvaluatorDef: EvaluatorDefinition = {
  name: 'input_tokens',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description: 'Returns summed prompt/input token usage across the trace.',
  async evaluate({ trace, log }) {
    const accessor = createTraceAccessor(requireTrace(trace, 'input_tokens'));

    return getTraceMetricResult({
      evaluatorName: 'input_tokens',
      traceId: accessor.traceId,
      resolveMetricValue: async () => {
        const { aggregations } = await accessor.runSearch<{
          input_tokens?: { value?: number | null };
        }>('traces', {
          size: 0,
          aggs: {
            input_tokens: {
              sum: {
                field: 'attributes.gen_ai.usage.input_tokens',
              },
            },
          },
        });

        return aggregations?.input_tokens?.value;
      },
      log,
    });
  },
};

export const outputTokensEvaluatorDef: EvaluatorDefinition = {
  name: 'output_tokens',
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description: 'Returns summed completion/output token usage across the trace.',
  async evaluate({ trace, log }) {
    const accessor = createTraceAccessor(requireTrace(trace, 'output_tokens'));

    return getTraceMetricResult({
      evaluatorName: 'output_tokens',
      traceId: accessor.traceId,
      resolveMetricValue: async () => {
        const { aggregations } = await accessor.runSearch<{
          output_tokens?: { value?: number | null };
        }>('traces', {
          size: 0,
          aggs: {
            output_tokens: {
              sum: {
                field: 'attributes.gen_ai.usage.output_tokens',
              },
            },
          },
        });

        return aggregations?.output_tokens?.value;
      },
      log,
    });
  },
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

        return aggregations?.tool_calls?.distinct_spans?.value;
      },
      log,
    });
  },
};

const ESTIMATED_COST_EVALUATOR_NAME = 'estimated_cost_usd';

// ES|QL rejects a query naming a field no index maps, and these appear only once a provider
// reported them, so the query only sums the ones the cluster knows about.
const getCacheColumns = async (
  esClient: ElasticsearchClient
): Promise<EstimatedCostCacheColumns> => {
  const { fields } = await esClient.fieldCaps({
    index: TRACES_INDEX_PATTERN,
    fields: [ESTIMATED_COST_CACHE_READ_FIELD, ESTIMATED_COST_CACHE_WRITE_FIELD],
    allow_no_indices: true,
    ignore_unavailable: true,
  });

  return {
    withCacheReads: Object.hasOwn(fields, ESTIMATED_COST_CACHE_READ_FIELD),
    withCacheWrites: Object.hasOwn(fields, ESTIMATED_COST_CACHE_WRITE_FIELD),
  };
};

let snapshotPriceTableVersion: string | undefined;

/**
 * Prices with the bundled EIS snapshot rather than the live catalog, so grading never makes an
 * outbound request from the Kibana server. The version fingerprint matches a live catalog with
 * the same prices, so costs from both stay comparable.
 */
const describeSnapshotPriceSource = () => {
  snapshotPriceTableVersion ??= getPriceTableVersion(EIS_MODEL_PRICES);
  return {
    priceSource: 'snapshot',
    priceTableVersion: snapshotPriceTableVersion,
    priceTableDate: PRICE_SNAPSHOT_DATE,
  };
};

/**
 * Shares its query and pricing with the `@kbn/evals` cost evaluator, so a trace scores the same
 * whether a Kibana suite or an external SDK asks, given the same price table.
 */
export const estimatedCostEvaluatorDef: EvaluatorDefinition = {
  name: ESTIMATED_COST_EVALUATOR_NAME,
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description:
    'Returns the estimated USD cost of the LLM calls in the trace, at Elastic Inference Service list prices.',
  async evaluate({ trace }) {
    const { traceId, esClient } = requireTrace(trace, ESTIMATED_COST_EVALUATOR_NAME);
    const query = buildEstimatedCostQuery(
      [traceId],
      await getCacheColumns(esClient),
      EIS_MODEL_PRICES
    );
    const usages = parseEstimatedCostUsage(await esClient.esql.query({ query }), EIS_MODEL_PRICES);

    if (usages.length === 0) {
      return {
        scores: [
          {
            name: ESTIMATED_COST_EVALUATOR_NAME,
            label: 'unavailable',
            explanation: `Trace ${traceId} has no spans that report token usage`,
          },
        ],
      };
    }

    // A partial sum would understate the cost, so one unpriced model leaves the trace unscored.
    const { costUsd, explanation } = summarizeEstimatedCost(usages);
    return {
      scores: [
        {
          name: ESTIMATED_COST_EVALUATOR_NAME,
          score: costUsd,
          ...(costUsd === null ? { label: 'unavailable' } : {}),
          explanation,
          metadata: { ...describeSnapshotPriceSource(), models: usages },
        },
      ],
    };
  },
};
