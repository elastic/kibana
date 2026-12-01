/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import type { SpendSource, SpendSourceQuery, UsageRecord } from './types';

export const WORKFLOW_EXECUTIONS_INDEX = '.workflows-executions';
export const WORKFLOW_EXECUTIONS_SPEND_SOURCE_ID = 'workflow_executions';

const UNKNOWN_CONNECTOR = '__unknown__';
const MAX_WORKFLOW_BUCKETS = 10_000;
const MAX_CONNECTOR_BUCKETS = 100;
/** Partial periods per search, so one search stays far below the bucket and clause limits. */
const MAX_PARTIAL_PERIODS_PER_SEARCH = 200;
const MAX_CONCURRENT_PARTIAL_SEARCHES = 4;

interface SumAgg {
  value: number | null;
}

interface ConnectorBucket {
  key: string;
  input: SumAgg;
  output: SumAgg;
  cached: SumAgg;
}

interface UsageBucket {
  input: SumAgg;
  output: SumAgg;
  cached: SumAgg;
  steps: { by_connector: { buckets: ConnectorBucket[] } };
}

interface WorkflowBucket extends UsageBucket {
  key: string;
}

interface UsageAggregations {
  whole?: { by_workflow: { buckets: WorkflowBucket[] } };
  partial?: { buckets: Record<string, UsageBucket> };
}

/** The runs of one workflow inside a time range, and the AI indices they count for. */
interface PartialPeriod {
  workflowId: string;
  from: Date;
  to: Date;
  aiIndexIds: Set<string>;
}

const sumAggs = (prefix: string): Record<string, estypes.AggregationsAggregationContainer> => ({
  input: { sum: { field: `${prefix}inputTokens` } },
  output: { sum: { field: `${prefix}outputTokens` } },
  cached: { sum: { field: `${prefix}cachedTokens` } },
});

const usageAggs = (): Record<string, estypes.AggregationsAggregationContainer> => ({
  ...sumAggs('usage.'),
  steps: {
    nested: { path: 'stepUsage' },
    aggs: {
      by_connector: {
        terms: {
          field: 'stepUsage.connectorId',
          size: MAX_CONNECTOR_BUCKETS,
          missing: UNKNOWN_CONNECTOR,
        },
        aggs: sumAggs('stepUsage.'),
      },
    },
  },
});

const toTokens = (bucket: Pick<ConnectorBucket, 'input' | 'output' | 'cached'>) => ({
  inputTokens: bucket.input.value ?? 0,
  outputTokens: bucket.output.value ?? 0,
  cachedTokens: bucket.cached.value ?? 0,
});

const toRecords = (
  bucket: UsageBucket,
  workflowId: string,
  aiIndexIds: Iterable<string>
): UsageRecord[] => {
  const perAiIndex: Array<Omit<UsageRecord, 'aiIndexId'>> = [];
  const stepTotals = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  for (const connectorBucket of bucket.steps.by_connector.buckets) {
    const tokens = toTokens(connectorBucket);
    stepTotals.inputTokens += tokens.inputTokens;
    stepTotals.outputTokens += tokens.outputTokens;
    stepTotals.cachedTokens += tokens.cachedTokens;
    perAiIndex.push({
      workflowId,
      ...(connectorBucket.key !== UNKNOWN_CONNECTOR && { connectorId: connectorBucket.key }),
      ...tokens,
    });
  }
  const executionTotals = toTokens(bucket);
  const remainder = {
    inputTokens: Math.max(0, executionTotals.inputTokens - stepTotals.inputTokens),
    outputTokens: Math.max(0, executionTotals.outputTokens - stepTotals.outputTokens),
    cachedTokens: Math.max(0, executionTotals.cachedTokens - stepTotals.cachedTokens),
  };
  if (remainder.inputTokens + remainder.outputTokens > 0) {
    perAiIndex.push({ workflowId, ...remainder });
  }
  return [...aiIndexIds].flatMap((aiIndexId) =>
    perAiIndex.map((record) => ({ aiIndexId, ...record }))
  );
};

const chunk = <T>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

/**
 * Splits the attachment periods into workflows attached for the whole window, which share one
 * aggregation however many AI indices they belong to, and partial periods, which each need a
 * time-bounded bucket of their own.
 */
const planPeriods = ({ from, to, aiIndices }: SpendSourceQuery) => {
  const whole = new Map<string, Set<string>>();
  const partial = new Map<string, PartialPeriod>();
  for (const { id, automations } of aiIndices) {
    for (const { workflowId, attachedAt, removedAt } of automations) {
      const start = attachedAt && attachedAt.getTime() > from.getTime() ? attachedAt : from;
      const end = removedAt && removedAt.getTime() < to.getTime() ? removedAt : to;
      if (start.getTime() >= end.getTime()) {
        continue;
      }
      if (start === from && end === to) {
        const aiIndexIds = whole.get(workflowId) ?? new Set<string>();
        whole.set(workflowId, aiIndexIds.add(id));
        continue;
      }
      const key = `${workflowId}|${start.getTime()}|${end.getTime()}`;
      const period = partial.get(key) ?? {
        workflowId,
        from: start,
        to: end,
        aiIndexIds: new Set<string>(),
      };
      period.aiIndexIds.add(id);
      partial.set(key, period);
    }
  }
  return { whole, partial: [...partial.values()] };
};

/**
 * Spend of the workflows attached to AI indices as automations, read from the token usage
 * the workflow engine records on each execution. Per-step usage carries the connector, so it
 * can be priced; usage a step reported without a connector is kept as unpriced.
 */
export const createWorkflowExecutionsSpendSource = ({
  getEsClient,
}: {
  getEsClient: () => ElasticsearchClient;
}): SpendSource => ({
  id: WORKFLOW_EXECUTIONS_SPEND_SOURCE_ID,
  getUsage: async (query) => {
    const { spaceId, from, to } = query;
    const { whole, partial } = planPeriods(query);

    const search = async (
      workflowIds: string[],
      aggs: Record<string, estypes.AggregationsAggregationContainer>
    ): Promise<UsageAggregations | undefined> => {
      let response: estypes.SearchResponse<unknown, UsageAggregations>;
      try {
        response = await getEsClient().search<unknown, UsageAggregations>({
          index: WORKFLOW_EXECUTIONS_INDEX,
          size: 0,
          track_total_hits: false,
          ignore_unavailable: true,
          allow_partial_search_results: false,
          query: {
            bool: {
              filter: [
                { term: { spaceId } },
                { terms: { workflowId: workflowIds } },
                { range: { createdAt: { gte: from.toISOString(), lt: to.toISOString() } } },
              ],
              must_not: [{ term: { isTestRun: true } }],
            },
          },
          aggs,
        });
      } catch (error) {
        if (isResponseError(error) && error.statusCode === 404) {
          return undefined;
        }
        throw error;
      }
      if (response.timed_out) {
        throw new Error('Workflow executions spend search timed out');
      }
      return response.aggregations;
    };

    const searchWhole = async (): Promise<UsageRecord[]> => {
      if (whole.size === 0) {
        return [];
      }
      const workflowIds = [...whole.keys()];
      const aggregations = await search(workflowIds, {
        whole: {
          filter: { terms: { workflowId: workflowIds } },
          aggs: {
            by_workflow: {
              terms: { field: 'workflowId', size: MAX_WORKFLOW_BUCKETS },
              aggs: usageAggs(),
            },
          },
        },
      });
      return (aggregations?.whole?.by_workflow.buckets ?? []).flatMap((bucket) =>
        toRecords(bucket, bucket.key, whole.get(bucket.key) ?? [])
      );
    };

    const searchPartial = async (periods: PartialPeriod[]): Promise<UsageRecord[]> => {
      const filters: Record<string, estypes.QueryDslQueryContainer> = {};
      periods.forEach(({ workflowId, from: start, to: end }, index) => {
        filters[`p${index}`] = {
          bool: {
            filter: [
              { term: { workflowId } },
              { range: { createdAt: { gte: start.toISOString(), lt: end.toISOString() } } },
            ],
          },
        };
      });
      const aggregations = await search([...new Set(periods.map((p) => p.workflowId))], {
        partial: { filters: { filters }, aggs: usageAggs() },
      });
      const buckets = aggregations?.partial?.buckets ?? {};
      return periods.flatMap(({ workflowId, aiIndexIds }, index) => {
        const bucket = buckets[`p${index}`];
        return bucket ? toRecords(bucket, workflowId, aiIndexIds) : [];
      });
    };

    const batches = chunk(partial, MAX_PARTIAL_PERIODS_PER_SEARCH);
    const partialResults: UsageRecord[][] = [];
    let nextBatch = 0;
    const runBatches = async () => {
      while (nextBatch < batches.length) {
        const index = nextBatch++;
        partialResults[index] = await searchPartial(batches[index]);
      }
    };
    const workers = Array.from(
      { length: Math.min(MAX_CONCURRENT_PARTIAL_SEARCHES, batches.length) },
      runBatches
    );
    const [wholeRecords] = await Promise.all([searchWhole(), ...workers]);
    return [...wholeRecords, ...partialResults.flat()];
  },
});
