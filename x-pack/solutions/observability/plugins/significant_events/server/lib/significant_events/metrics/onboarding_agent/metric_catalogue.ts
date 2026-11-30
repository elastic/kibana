/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { ExploreSource } from './known_knowledge';
import type { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery, type QueryResult } from './run_query';
import { buildSafeQuery, getSourceIndexPatterns, toEsqlFieldName } from './safe_query';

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
]);
const MAX_GROUPS = 120;
const MAX_FIELDS = 200;
const GROUP_EXAMPLES = 4;
const FIELD_NAME = /^[\w.@-]{1,300}$/;
const MAX_KEYWORD_FIELDS = 80;

interface CatalogueField {
  name: string;
  es_types: string[];
  metric_type?: string;
  dimension: boolean;
  numeric: boolean;
}

export interface CatalogueContext {
  esClient: ElasticsearchClient;
  source: ExploreSource;
  budget: MetricsOnboardingBudget;
  signal?: AbortSignal;
}

const groupKey = (name: string): string => {
  const parts = name.split('.');
  return parts.length >= 3 ? parts.slice(0, 2).join('.') : parts[0];
};

const loadFields = async ({
  esClient,
  source,
  signal,
}: CatalogueContext): Promise<CatalogueField[]> => {
  const index = getSourceIndexPatterns(source.esql);
  if (index.length === 0) {
    return [];
  }
  const response = await esClient.fieldCaps(
    {
      index,
      fields: '*',
      include_unmapped: false,
      ignore_unavailable: true,
      allow_no_indices: true,
      index_filter: { range: { '@timestamp': { gte: 'now-1h' } } },
    },
    { signal }
  );
  return Object.entries(response.fields).flatMap(([name, byType]): CatalogueField[] => {
    const entries = Object.entries(byType);
    if (name.startsWith('_') || entries.some(([, caps]) => caps.metadata_field)) {
      return [];
    }
    const metricType = entries.find(([, caps]) => caps.time_series_metric)?.[1].time_series_metric;
    const dimension = entries.some(([, caps]) => caps.time_series_dimension === true);
    const esTypes = entries.map(([type]) => type).filter((type) => type !== 'object');
    const numeric = esTypes.some((type) => NUMERIC_TYPES.has(type));
    if (!metricType && !dimension && !numeric && !esTypes.includes('keyword')) {
      return [];
    }
    return [{ name, es_types: esTypes, metric_type: metricType ?? undefined, dimension, numeric }];
  });
};

/** Lists the source's metric and dimension fields, grouped by name prefix. */
export const getMetricCatalogue = async (context: CatalogueContext, prefix?: string) => {
  const fields = await loadFields(context);
  if (prefix) {
    const matching = fields.filter(({ name }) => name.startsWith(prefix));
    return {
      prefix,
      total: matching.length,
      truncated: matching.length > MAX_FIELDS,
      fields: matching
        .slice(0, MAX_FIELDS)
        .map(({ name, es_types: esTypes, metric_type: metricType, dimension }) => ({
          name,
          ...(toEsqlFieldName(name) !== name ? { esql_name: toEsqlFieldName(name) } : {}),
          es_types: esTypes,
          ...(metricType ? { metric_type: metricType } : {}),
          ...(dimension ? { dimension } : {}),
        })),
    };
  }
  const groups = new Map<
    string,
    {
      gauges: number;
      counters: number;
      other_metrics: number;
      untyped_numeric: number;
      dimensions: number;
      keywords: number;
      examples: string[];
    }
  >();
  for (const field of fields) {
    const key = groupKey(field.name);
    const group = groups.get(key) ?? {
      gauges: 0,
      counters: 0,
      other_metrics: 0,
      untyped_numeric: 0,
      dimensions: 0,
      keywords: 0,
      examples: [],
    };
    if (field.metric_type === 'gauge') group.gauges++;
    else if (field.metric_type === 'counter') group.counters++;
    else if (field.metric_type) group.other_metrics++;
    else if (field.dimension) group.dimensions++;
    else if (field.numeric) group.untyped_numeric++;
    else group.keywords++;
    if ((field.metric_type || field.numeric) && group.examples.length < GROUP_EXAMPLES) {
      group.examples.push(field.name);
    }
    groups.set(key, group);
  }
  const sorted = [...groups.entries()]
    .map(([group, counts]) => ({ prefix: group, ...counts }))
    .filter(
      ({ gauges, counters, other_metrics: other, untyped_numeric: numeric, dimensions }) =>
        gauges + counters + other + numeric + dimensions > 0
    )
    .sort(
      (left, right) =>
        right.gauges +
        right.counters +
        right.untyped_numeric -
        (left.gauges + left.counters + left.untyped_numeric)
    );
  return {
    index_patterns: getSourceIndexPatterns(context.source.esql),
    time_series_typed_fields: fields.filter(({ metric_type: metricType }) => metricType).length,
    untyped_numeric_fields: fields.filter(
      ({ metric_type: metricType, numeric }) => !metricType && numeric
    ).length,
    dimension_fields: fields.filter(({ dimension }) => dimension).length,
    keyword_fields: fields
      .filter(
        ({ metric_type: metricType, numeric, dimension }) => !metricType && !numeric && !dimension
      )
      .map(({ name }) => name)
      .slice(0, MAX_KEYWORD_FIELDS),
    groups_total: sorted.length,
    groups: sorted.slice(0, MAX_GROUPS),
  };
};

const quote = (field: string): string => {
  if (!FIELD_NAME.test(field)) {
    throw new Error(`Unsupported field name: ${field}`);
  }
  return `\`${field}\``;
};

const spreadAggregations = (
  field: string,
  suffix: string,
  condition?: string,
  percentiles = true
) => {
  const where = condition ? ` WHERE ${condition}` : '';
  return [
    `samples_${suffix} = COUNT(${field})${where}`,
    `min_${suffix} = MIN(${field})${where}`,
    ...(percentiles
      ? [
          `p50_${suffix} = PERCENTILE(${field}, 50)${where}`,
          `p95_${suffix} = PERCENTILE(${field}, 95)${where}`,
          `p99_${suffix} = PERCENTILE(${field}, 99)${where}`,
        ]
      : [`avg_${suffix} = AVG(${field})${where}`]),
    `max_${suffix} = MAX(${field})${where}`,
  ].join(', ');
};

const settle = async (
  label: string,
  run: () => Promise<QueryResult>
): Promise<Record<string, unknown>> => {
  try {
    const { rows, took_ms: tookMs } = await run();
    return { [label]: rows, [`${label}_took_ms`]: tookMs };
  } catch (error) {
    return { [`${label}_error`]: error instanceof Error ? error.message : String(error) };
  }
};

/** Spread over 24 hours and 7 days, series count, and top dimension values for one metric. */
export const describeMetric = async (
  context: CatalogueContext,
  {
    field,
    dimensions = [],
    filter,
    counter = false,
  }: { field: string; dimensions?: string[]; filter?: string; counter?: boolean }
) => {
  const metric = quote(field);
  const dims = dimensions.slice(0, 4).map(quote);
  const extra = filter ? ` AND (${filter})` : '';
  const run = (pipeline: string) => () =>
    runBudgetedQuery({
      esClient: context.esClient,
      query: buildSafeQuery(context.source.esql, pipeline),
      budget: context.budget,
      signal: context.signal,
    });

  const results: Record<string, unknown> = { field, dimensions, filter, counter };
  const spreadQuery = (percentiles: boolean) =>
    run(
      `WHERE @timestamp > NOW() - 7 days AND ${metric} IS NOT NULL${extra}
| STATS ${spreadAggregations(metric, '24h', '@timestamp > NOW() - 24 hours', percentiles)}, ${spreadAggregations(metric, '7d', undefined, percentiles)}
| LIMIT 1`
    );
  const spread = await settle('spread', spreadQuery(true));
  // Some metric types (pre-aggregated or histogram fields) support MIN, MAX and AVG but no percentiles.
  Object.assign(
    results,
    'spread_error' in spread ? await settle('spread', spreadQuery(false)) : spread
  );
  Object.assign(
    results,
    await settle(
      'datasets',
      run(
        `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS samples = COUNT(${metric}) BY data_stream.dataset
| SORT samples DESC
| LIMIT 10`
      )
    )
  );
  if (dims.length > 0) {
    Object.assign(
      results,
      await settle(
        'series',
        run(
          `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS samples = COUNT(${metric}) BY ${dims.join(', ')}
| STATS series = COUNT(*), ${dims.map((dim, index) => `distinct_${index} = COUNT_DISTINCT(${dim})`).join(', ')}
| LIMIT 1`
        )
      )
    );
    for (const [index, dim] of dims.entries()) {
      Object.assign(
        results,
        await settle(
          `top_values_${dimensions[index]}`,
          run(
            `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS samples = COUNT(${metric}), p50 = PERCENTILE(${metric}, 50), max = MAX(${metric}) BY ${dim}
| SORT samples DESC
| LIMIT 5`
          )
        )
      );
    }
    if (counter) {
      Object.assign(
        results,
        await settle(
          'increase_per_5m',
          run(
            `WHERE @timestamp > NOW() - 24 hours AND ${metric} IS NOT NULL${extra}
| STATS increase = MAX(${metric}) - MIN(${metric}) BY bucket = BUCKET(@timestamp, 5 minutes), ${dims.join(', ')}
| STATS samples = COUNT(increase), p50 = PERCENTILE(increase, 50), p95 = PERCENTILE(increase, 95), p99 = PERCENTILE(increase, 99), max = MAX(increase)
| LIMIT 1`
          )
        )
      );
    }
  }
  return results;
};
