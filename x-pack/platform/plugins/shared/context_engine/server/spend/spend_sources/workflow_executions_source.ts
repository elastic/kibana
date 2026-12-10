/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import type { SpendSource, SpendSourceQuery, UsageRecord } from './types';

export const WORKFLOW_EXECUTIONS_INDEX = '.workflows-executions';
/**
 * The data stream the workflows execution engine writes to with `storage.source: data_stream`
 * (`WORKFLOWS_EXECUTIONS_DATA_STREAM` in workflows_execution_engine, not exported). Executions
 * written before the switch stay in the plain index, so both are read.
 */
export const WORKFLOW_EXECUTIONS_DATA_STREAM = '.workflows-executions-data-stream';

/**
 * The two places executions are stored. The plain index maps `stepUsage` as `nested`; the data
 * stream maps it as a plain object, which a nested aggregation matches no step of and which
 * cannot be grouped by connector with a terms aggregation (the steps of a run are flattened). Each
 * is therefore searched on its own, with the aggregation that fits its mapping.
 */
type StorageTarget = 'plain_index' | 'data_stream';
const TARGETS: StorageTarget[] = ['plain_index', 'data_stream'];
const STORAGE_TARGETS: Record<StorageTarget, string> = {
  plain_index: WORKFLOW_EXECUTIONS_INDEX,
  data_stream: WORKFLOW_EXECUTIONS_DATA_STREAM,
};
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

/** Step usage per connector as `[input, output, cached]`, from a scripted metric. */
interface StepUsageByConnector {
  by_connector: { value: Record<string, number[]> | null };
}

interface UsageBucket {
  input: SumAgg;
  output: SumAgg;
  cached: SumAgg;
  steps?: { by_connector: { buckets: ConnectorBucket[] } } | StepUsageByConnector;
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

/**
 * Sums the steps of each run by connector, reading the step usage from the document source of
 * the runs that recorded any; runs without step usage keep reaching the totals of `usage.*`.
 */
const OBJECT_STEP_USAGE_AGG: estypes.AggregationsAggregationContainer = {
  filter: {
    bool: {
      should: [
        { exists: { field: 'stepUsage.inputTokens' } },
        { exists: { field: 'stepUsage.outputTokens' } },
      ],
      minimum_should_match: 1,
    },
  },
  aggs: {
    by_connector: {
      scripted_metric: {
        init_script: 'state.byConnector = new HashMap()',
        map_script: `
      def steps = params._source.stepUsage;
      if (steps == null) { return; }
      def list = steps instanceof List ? steps : [steps];
      for (def step : list) {
        def key = step.connectorId == null ? '${UNKNOWN_CONNECTOR}' : step.connectorId;
        def sums = state.byConnector.computeIfAbsent(key, k -> new long[3]);
        sums[0] += step.inputTokens == null ? 0 : step.inputTokens;
        sums[1] += step.outputTokens == null ? 0 : step.outputTokens;
        sums[2] += step.cachedTokens == null ? 0 : step.cachedTokens;
      }
    `,
        combine_script: 'return state.byConnector',
        reduce_script: `
      def total = new HashMap();
      for (state in states) {
        if (state == null) { continue; }
        for (entry in state.entrySet()) {
          def sums = total.computeIfAbsent(entry.getKey(), k -> new long[3]);
          sums[0] += entry.getValue()[0];
          sums[1] += entry.getValue()[1];
          sums[2] += entry.getValue()[2];
        }
      }
      return total;
    `,
      },
    },
  },
};

/** Without `withSteps`, the usage of a run is its totals only, which count as unpriced. */
const usageAggs = (
  target: StorageTarget,
  withSteps: boolean
): Record<string, estypes.AggregationsAggregationContainer> => ({
  ...sumAggs('usage.'),
  ...(!withSteps
    ? {}
    : target === 'data_stream'
      ? { steps: OBJECT_STEP_USAGE_AGG }
      : nestedStepUsageAggs()),
});

const nestedStepUsageAggs = (): Record<string, estypes.AggregationsAggregationContainer> => ({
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

const toConnectorBuckets = ({ steps }: UsageBucket): ConnectorBucket[] => {
  if (!steps) {
    return [];
  }
  const { by_connector: byConnector } = steps;
  return 'buckets' in byConnector
    ? byConnector.buckets
    : Object.entries(byConnector.value ?? {}).map(([key, [input, output, cached]]) => ({
        key,
        input: { value: input },
        output: { value: output },
        cached: { value: cached },
      }));
};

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
  for (const connectorBucket of toConnectorBuckets(bucket)) {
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
  return [...aiIndexIds].flatMap((aiIndexId, copy) =>
    perAiIndex.map((record) => ({
      aiIndexId,
      ...record,
      ...(copy > 0 && { countsTowardSpace: false }),
    }))
  );
};

/**
 * Cached tokens are a subset of the input, and pricing caps them at the input of each record. The
 * cap is applied per slice before summing, so excess cached tokens of one slice cannot discount
 * the uncached input of another.
 */
const cachedWithinInput = ({ cachedTokens, inputTokens }: UsageRecord) =>
  Math.min(cachedTokens, inputTokens);

/**
 * Sums the records of the slices of time, so that how many records a space has depends on its AI
 * indices, workflows and connectors, not on how staggered the attachments are.
 */
const rollUpInto = (rolled: Map<string, UsageRecord>, records: UsageRecord[]): void => {
  for (const record of records) {
    const key = [
      record.aiIndexId,
      record.workflowId,
      record.connectorId ?? '',
      record.countsTowardSpace === false,
    ].join('|');
    const existing = rolled.get(key);
    if (existing) {
      existing.inputTokens += record.inputTokens;
      existing.outputTokens += record.outputTokens;
      existing.cachedTokens += cachedWithinInput(record);
    } else {
      rolled.set(key, { ...record, cachedTokens: cachedWithinInput(record) });
    }
  }
};

const chunk = <T>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

/**
 * Cuts the time of each workflow at every attach and removal boundary across AI indices, so each
 * slice of time is queried once and belongs to every AI index attached during it. Slices covering
 * the whole window share one aggregation however many AI indices they belong to; the rest each
 * need a time-bounded bucket of their own.
 */
const planPeriods = ({ from, to, aiIndices }: SpendSourceQuery) => {
  const attachments = new Map<string, Array<{ aiIndexId: string; start: number; end: number }>>();
  for (const { id, automations } of aiIndices) {
    for (const { workflowId, attachedAt, removedAt } of automations) {
      const start = Math.max(from.getTime(), attachedAt?.getTime() ?? from.getTime());
      const end = Math.min(to.getTime(), removedAt?.getTime() ?? to.getTime());
      if (start < end) {
        const list = attachments.get(workflowId) ?? [];
        list.push({ aiIndexId: id, start, end });
        attachments.set(workflowId, list);
      }
    }
  }

  const whole = new Map<string, Set<string>>();
  const partial: PartialPeriod[] = [];
  for (const [workflowId, list] of attachments) {
    const boundaries = [...new Set(list.flatMap(({ start, end }) => [start, end]))].sort(
      (a, b) => a - b
    );
    const slices: Array<{ start: number; end: number; aiIndexIds: Set<string> }> = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const [start, end] = [boundaries[i], boundaries[i + 1]];
      const aiIndexIds = new Set(
        list.filter((a) => a.start <= start && a.end >= end).map((a) => a.aiIndexId)
      );
      if (aiIndexIds.size === 0) {
        continue;
      }
      const last = slices[slices.length - 1];
      if (
        last &&
        last.end === start &&
        last.aiIndexIds.size === aiIndexIds.size &&
        [...aiIndexIds].every((id) => last.aiIndexIds.has(id))
      ) {
        last.end = end;
      } else {
        slices.push({ start, end, aiIndexIds });
      }
    }
    for (const { start, end, aiIndexIds } of slices) {
      if (start === from.getTime() && end === to.getTime()) {
        whole.set(workflowId, aiIndexIds);
      } else {
        partial.push({ workflowId, from: new Date(start), to: new Date(end), aiIndexIds });
      }
    }
  }
  return { whole, partial };
};

/**
 * Spend of the workflows attached to AI indices as automations, read from the token usage
 * the workflow engine records on each execution. Per-step usage carries the connector, so it
 * can be priced; usage a step reported without a connector is kept as unpriced.
 */
export const createWorkflowExecutionsSpendSource = ({
  getEsClient,
  logger,
}: {
  getEsClient: () => ElasticsearchClient;
  logger?: Logger;
}): SpendSource => ({
  id: WORKFLOW_EXECUTIONS_SPEND_SOURCE_ID,
  getUsage: async (query) => {
    const { spaceId, from, to } = query;
    const { whole, partial } = planPeriods(query);

    const search = async (
      target: StorageTarget,
      workflowIds: string[],
      aggs: Record<string, estypes.AggregationsAggregationContainer>
    ): Promise<UsageAggregations | undefined> => {
      let response: estypes.SearchResponse<unknown, UsageAggregations>;
      try {
        response = await getEsClient().search<unknown, UsageAggregations>({
          index: STORAGE_TARGETS[target],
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

    // The data stream is read through a script, which a cluster may refuse. Then it falls back to
    // run totals, which count as unpriced. A failure of the totals alone is not hidden: it fails
    // the request, as incomplete usage would otherwise look like zero spend.
    let dataStreamSteps = true;
    const searchTarget = async (
      target: StorageTarget,
      workflowIds: string[],
      buildAggs: (withSteps: boolean) => Record<string, estypes.AggregationsAggregationContainer>
    ): Promise<UsageAggregations | undefined> => {
      if (target === 'plain_index') {
        return search(target, workflowIds, buildAggs(true));
      }
      const withSteps = dataStreamSteps;
      try {
        return await search(target, workflowIds, buildAggs(withSteps));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (!withSteps) {
          logger?.warn(
            `Reading the workflow executions data stream for the AI spend failed: ${reason}`
          );
          throw error;
        }
        logger?.warn(
          `Reading the step usage of the workflow executions data stream failed, counting its usage as unpriced: ${reason}`
        );
        dataStreamSteps = false;
        return search(target, workflowIds, buildAggs(false)).catch((retryError) => {
          const retryReason = retryError instanceof Error ? retryError.message : String(retryError);
          logger?.warn(
            `Reading the workflow executions data stream for the AI spend failed: ${retryReason}`
          );
          throw retryError;
        });
      }
    };

    const searchWhole = async (): Promise<UsageRecord[]> => {
      const chunks = chunk([...whole.keys()], MAX_WORKFLOW_BUCKETS);
      const results: UsageRecord[][] = [];
      for (const workflowIds of chunks) {
        for (const target of TARGETS) {
          const aggregations = await searchTarget(target, workflowIds, (withSteps) => ({
            whole: {
              filter: { terms: { workflowId: workflowIds } },
              aggs: {
                by_workflow: {
                  terms: { field: 'workflowId', size: MAX_WORKFLOW_BUCKETS },
                  aggs: usageAggs(target, withSteps),
                },
              },
            },
          }));
          results.push(
            (aggregations?.whole?.by_workflow.buckets ?? []).flatMap((bucket) =>
              toRecords(bucket, bucket.key, whole.get(bucket.key) ?? [])
            )
          );
        }
      }
      return results.flat();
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
      const records: UsageRecord[] = [];
      for (const target of TARGETS) {
        const workflowIds = [...new Set(periods.map((p) => p.workflowId))];
        const aggregations = await searchTarget(target, workflowIds, (withSteps) => ({
          partial: { filters: { filters }, aggs: usageAggs(target, withSteps) },
        }));
        const buckets = aggregations?.partial?.buckets ?? {};
        periods.forEach(({ workflowId, aiIndexIds }, index) => {
          const bucket = buckets[`p${index}`];
          if (bucket) {
            records.push(...toRecords(bucket, workflowId, aiIndexIds));
          }
        });
      }
      return records;
    };

    const batches = chunk(partial, MAX_PARTIAL_PERIODS_PER_SEARCH);
    const rolled = new Map<string, UsageRecord>();
    let nextBatch = 0;
    let hasFailed = false;
    const runBatches = async () => {
      while (!hasFailed && nextBatch < batches.length) {
        const index = nextBatch++;
        try {
          rollUpInto(rolled, await searchPartial(batches[index]));
        } catch (error) {
          hasFailed = true;
          throw error;
        }
      }
    };
    const workers = Array.from(
      { length: Math.min(MAX_CONCURRENT_PARTIAL_SEARCHES, batches.length) },
      runBatches
    );
    const wholeSearch = searchWhole().catch((error) => {
      hasFailed = true;
      throw error;
    });
    const [wholeRecords] = await Promise.all([wholeSearch, ...workers]);
    rollUpInto(rolled, wholeRecords);
    return [...rolled.values()];
  },
});
