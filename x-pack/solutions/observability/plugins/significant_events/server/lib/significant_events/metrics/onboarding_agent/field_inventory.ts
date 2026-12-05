/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { ExploreSource } from './known_knowledge';
import {
  collapseRatePairs,
  inactiveReason,
  mergeStreamsBySchema,
  toDataStreamName,
  type FieldActivity,
  type StreamFamily,
} from './prune';
import { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery } from './run_query';
import { buildSafeQuery, getSourceIndexPatterns } from './safe_query';

const NUMERIC_TYPES = new Set([
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'half_float',
  'scaled_float',
  'unsigned_long',
  'aggregate_metric_double',
  'histogram',
  'exponential_histogram',
  'tdigest',
]);
// ES|QL cannot aggregate these, so activity is not measured for them.
const NOT_AGGREGATABLE = new Set(['histogram']);
const ACTIVITY_BATCH = 40;
const PRUNING_QUERY_BUDGET_MS = 120_000;
const FIELD_NAME = /^[\w.@-]{1,300}$/;

export interface InventoryField {
  name: string;
  mapping_types: string[];
  metric_type?: string;
  dimension: boolean;
  numeric: boolean;
  /** Set when a twin field holds this metric's rate. */
  rate_field?: string;
  /** Set when the metric held one value over the last hour. */
  steady_value?: number;
}

export interface SteadyField {
  field: string;
  type: string;
  value: number;
  reason: string;
}

export interface FieldInventory {
  /** Fields the agent sees: dimensions, keywords and metrics with data in the last hour. */
  fields: InventoryField[];
  /** Metrics that stayed at one value (always zero or constant); kept, listed so none is hidden. */
  steady_fields: SteadyField[];
  streams: number;
  stream_families: StreamFamily[];
  single_streams: string[];
  pruned: Record<'no_data' | 'rate_twin', { count: number; examples: string[] }>;
}

export interface InventoryContext {
  esClient: ElasticsearchClient;
  source: ExploreSource;
  signal?: AbortSignal;
  cached?: <T>(key: string, load: () => Promise<T>) => Promise<T>;
}

const quote = (field: string) => `\`${field}\``;

const measureActivity = async (
  context: InventoryContext,
  fields: InventoryField[]
): Promise<Map<string, FieldActivity>> => {
  const budget = new MetricsOnboardingBudget({
    maxToolCalls: Number.MAX_SAFE_INTEGER,
    maxQueryMs: PRUNING_QUERY_BUDGET_MS,
    maxProposals: 0,
  });
  const activity = new Map<string, FieldActivity>();
  const measurable = fields.filter(
    ({ name, mapping_types: types }) =>
      FIELD_NAME.test(name) && !types.some((type) => NOT_AGGREGATABLE.has(type))
  );
  for (let start = 0; start < measurable.length; start += ACTIVITY_BATCH) {
    const batch = measurable.slice(start, start + ACTIVITY_BATCH);
    const aggregations = batch
      .map(({ name, metric_type: metricType }, index) => {
        // ES|QL rejects MIN and MAX on counter types; converting first keeps the batch valid.
        const value = metricType === 'counter' ? `TO_DOUBLE(${quote(name)})` : quote(name);
        return `c${index} = COUNT(${value}), lo${index} = MIN(${value}), hi${index} = MAX(${value})`;
      })
      .join(', ');
    try {
      const { rows } = await runBudgetedQuery({
        esClient: context.esClient,
        query: buildSafeQuery(
          context.source.esql,
          `WHERE @timestamp > NOW() - 1 hour | STATS ${aggregations} | LIMIT 1`
        ),
        budget,
        signal: context.signal,
      });
      const [row] = rows;
      batch.forEach(({ name }, index) => {
        const count = row?.[`c${index}`];
        const low = row?.[`lo${index}`];
        const high = row?.[`hi${index}`];
        activity.set(name, {
          count: typeof count === 'number' ? count : 0,
          min: typeof low === 'number' ? low : null,
          max: typeof high === 'number' ? high : null,
        });
      });
    } catch {
      // A batch that fails keeps its fields: pruning only drops what it measured.
    }
  }
  return activity;
};

const loadInventory = async (context: InventoryContext): Promise<FieldInventory> => {
  const index = getSourceIndexPatterns(context.source.esql);
  const empty = { count: 0, examples: [] as string[] };
  const pruned: FieldInventory['pruned'] = {
    no_data: { ...empty, examples: [] },
    rate_twin: { ...empty, examples: [] },
  };
  if (index.length === 0) {
    return {
      fields: [],
      steady_fields: [],
      streams: 0,
      stream_families: [],
      single_streams: [],
      pruned,
    };
  }
  const response = await context.esClient.fieldCaps(
    {
      index,
      fields: '*',
      include_unmapped: true,
      ignore_unavailable: true,
      allow_no_indices: true,
      index_filter: { range: { '@timestamp': { gte: 'now-1h' } } },
    },
    { signal: context.signal }
  );
  const indices = Array.isArray(response.indices) ? response.indices : [response.indices];
  const streams = [...new Set(indices.map(toDataStreamName))];

  const all: InventoryField[] = [];
  const missingIn = new Map<string, Set<string>>();
  for (const [name, byType] of Object.entries(response.fields)) {
    const entries = Object.entries(byType).filter(([type]) => type !== 'unmapped');
    if (name.startsWith('_') || entries.some(([, caps]) => caps.metadata_field)) {
      continue;
    }
    const unmapped = byType.unmapped?.indices;
    if (unmapped) {
      const list = Array.isArray(unmapped) ? unmapped : [unmapped];
      missingIn.set(name, new Set(list.map(toDataStreamName)));
    }
    const metricType = entries.find(([, caps]) => caps.time_series_metric)?.[1].time_series_metric;
    const dimension = entries.some(([, caps]) => caps.time_series_dimension === true);
    const mappingTypes = entries.map(([type]) => type).filter((type) => type !== 'object');
    const numeric = mappingTypes.some((type) => NUMERIC_TYPES.has(type));
    if (!metricType && !dimension && !numeric && !mappingTypes.includes('keyword')) {
      continue;
    }
    all.push({
      name,
      mapping_types: mappingTypes,
      metric_type: metricType ?? undefined,
      dimension,
      numeric,
    });
  }

  const metrics = all.filter(({ numeric, dimension }) => numeric && !dimension);
  const activity = await measureActivity(context, metrics);
  // Only fields with no data are dropped; a steady value can still matter (a zero error count, a constant denominator).
  const inactive = new Set<string>();
  const steadyValues = new Map<string, number>();
  for (const field of metrics) {
    const measured = activity.get(field.name);
    const reason = measured ? inactiveReason(measured) : undefined;
    if (reason === 'no_data') {
      inactive.add(field.name);
      pruned.no_data.count++;
      if (pruned.no_data.examples.length < 8) pruned.no_data.examples.push(field.name);
    } else if (reason && typeof measured?.min === 'number') {
      steadyValues.set(field.name, measured.min);
    }
  }
  const { collapsed } = collapseRatePairs(
    metrics.map(({ name }) => name).filter((name) => !inactive.has(name))
  );
  const rateTwins = new Map(collapsed.map(({ field, rate_field: rate }) => [rate, field]));
  pruned.rate_twin.count = collapsed.length;
  pruned.rate_twin.examples = collapsed.slice(0, 8).map(({ rate_field: rate }) => rate);
  const rateOf = new Map(collapsed.map(({ field, rate_field: rate }) => [field, rate]));

  const fields = all
    .filter(({ name }) => !inactive.has(name) && !rateTwins.has(name))
    .map((field) => ({
      ...field,
      ...(rateOf.has(field.name) ? { rate_field: rateOf.get(field.name) } : {}),
      ...(steadyValues.has(field.name) ? { steady_value: steadyValues.get(field.name) } : {}),
    }));
  const steadyFields = fields.flatMap(({ name, mapping_types: types, steady_value: value }) =>
    value === undefined
      ? []
      : [
          {
            field: name,
            type: types.join('|'),
            value,
            reason: value === 0 ? 'always 0' : `constant ${value}`,
          },
        ]
  );

  const live = fields
    .filter(({ numeric, dimension }) => numeric && !dimension)
    .map(({ name }) => name);
  const streamFields = new Map(
    streams.map((stream) => [
      stream,
      new Set(live.filter((name) => !missingIn.get(name)?.has(stream))),
    ])
  );
  const { families, single } = mergeStreamsBySchema(streamFields);
  return {
    fields,
    steady_fields: steadyFields,
    streams: streams.length,
    stream_families: families,
    single_streams: single.slice(0, 40),
    pruned,
  };
};

/** The source's fields after deterministic pruning, cached for the run. */
export const getFieldInventory = (context: InventoryContext): Promise<FieldInventory> =>
  context.cached
    ? context.cached(`inventory:${context.source.id}`, () => loadInventory(context))
    : loadInventory(context);
