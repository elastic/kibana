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
  'tdigest',
]);
const MAX_FAMILIES = 40;
const MAX_FAMILY_FIELDS = 60;
const FIELD_NAME = /^[\w.@-]{1,300}$/;

// What ES|QL aggregations mean for each kind of field. Checked against ES|QL behavior, not docs.
const MAPPING_TYPE_NOTES: Readonly<Record<string, string>> = {
  aggregate_metric_double:
    'Each document is a pre-aggregated summary of many raw values (some of min, max, sum, value_count). COUNT returns the number of raw values, SUM the sum of raw values, AVG their mean (SUM / COUNT). MIN and MAX are null unless the summary stores them. PERCENTILE does not give a percentile of the raw values.',
  histogram:
    'Each document holds a distribution of raw values. ES|QL aggregations, PERCENTILE included, do not accept this type.',
  exponential_histogram:
    'Each document holds a distribution of raw values. PERCENTILE accepts this type.',
  tdigest: 'Each document holds a distribution of raw values. PERCENTILE accepts this type.',
};
const METRIC_TYPE_NOTES: Readonly<Record<string, string>> = {
  counter:
    'A running total per series that only goes up (and resets). The raw value, its AVG or its PERCENTILE do not measure activity; use the increase per series over the window (MAX - MIN BY the series fields).',
  gauge: 'A point-in-time value. AVG, MAX and percentiles over samples are meaningful.',
};
const UNTYPED_NOTE =
  'The mapping does not say whether this is a gauge or a counter. describe_metric with counter: true shows whether it only goes up.';

interface CatalogueField {
  name: string;
  mapping_types: string[];
  metric_type?: string;
  dimension: boolean;
  numeric: boolean;
}

export interface CatalogueContext {
  esClient: ElasticsearchClient;
  source: ExploreSource;
  budget: MetricsOnboardingBudget;
  signal?: AbortSignal;
  cached?: <T>(key: string, load: () => Promise<T>) => Promise<T>;
}

const familyOf = (name: string): string => {
  const parts = name.split('.');
  return parts.length >= 3 ? parts.slice(0, 2).join('.') : parts[0];
};

const fieldKind = ({ metric_type: metricType, dimension, numeric }: CatalogueField) =>
  metricType ?? (dimension ? 'dimension' : numeric ? 'untyped_numeric' : 'keyword');

const fieldNotes = (field: CatalogueField): string[] => [
  ...field.mapping_types.flatMap((type) =>
    MAPPING_TYPE_NOTES[type] ? [MAPPING_TYPE_NOTES[type]] : []
  ),
  ...(field.metric_type && METRIC_TYPE_NOTES[field.metric_type]
    ? [METRIC_TYPE_NOTES[field.metric_type]]
    : []),
  ...(!field.metric_type && field.numeric && !field.dimension ? [UNTYPED_NOTE] : []),
];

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
    const mappingTypes = entries.map(([type]) => type).filter((type) => type !== 'object');
    const numeric = mappingTypes.some((type) => NUMERIC_TYPES.has(type));
    if (!metricType && !dimension && !numeric && !mappingTypes.includes('keyword')) {
      return [];
    }
    return [
      {
        name,
        mapping_types: mappingTypes,
        metric_type: metricType ?? undefined,
        dimension,
        numeric,
      },
    ];
  });
};

const getFields = (context: CatalogueContext) =>
  context.cached
    ? context.cached(`catalogue:${context.source.id}`, () => loadFields(context))
    : loadFields(context);

const countBy = (values: string[]) =>
  values.reduce<Record<string, number>>((counts, value) => {
    counts[value] = (counts[value] ?? 0) + 1;
    return counts;
  }, {});

const presentNotes = (fields: CatalogueField[]) => {
  const mappingTypes = new Set(fields.flatMap(({ mapping_types: types }) => types));
  const metricTypes = new Set(fields.flatMap(({ metric_type: type }) => (type ? [type] : [])));
  return {
    ...Object.fromEntries(
      [...mappingTypes].flatMap((type) =>
        MAPPING_TYPE_NOTES[type] ? [[type, MAPPING_TYPE_NOTES[type]]] : []
      )
    ),
    ...Object.fromEntries(
      [...metricTypes].flatMap((type) =>
        METRIC_TYPE_NOTES[type] ? [[type, METRIC_TYPE_NOTES[type]]] : []
      )
    ),
  };
};

const describeField = (field: CatalogueField) => ({
  name: field.name,
  ...(toEsqlFieldName(field.name) !== field.name ? { esql_name: toEsqlFieldName(field.name) } : {}),
  mapping_types: field.mapping_types,
  kind: fieldKind(field),
});

/**
 * Without arguments: a compact summary of metric families (fields grouped by name prefix) with
 * counts per kind and mapping type. With `family`: the fields of one family. With `field`: one
 * field's mapping and what aggregations mean for it.
 */
export const getMetricCatalogue = async (
  context: CatalogueContext,
  { family, field }: { family?: string; field?: string } = {}
) => {
  const fields = await getFields(context);
  if (field) {
    const match = fields.find(({ name }) => name === field);
    return match
      ? { ...describeField(match), notes: fieldNotes(match) }
      : { field, error: 'No field with recent data has this name.' };
  }
  if (family) {
    const matching = fields.filter(({ name }) => name === family || name.startsWith(`${family}.`));
    const metricsFirst = [...matching].sort(
      (left, right) => Number(right.numeric) - Number(left.numeric)
    );
    return {
      family,
      total: matching.length,
      ...(matching.length > MAX_FAMILY_FIELDS
        ? {
            truncated: true,
            sub_families: countBy(
              matching.map(({ name }) =>
                name
                  .split('.')
                  .slice(0, family.split('.').length + 1)
                  .join('.')
              )
            ),
          }
        : {}),
      fields: metricsFirst.slice(0, MAX_FAMILY_FIELDS).map(describeField),
      notes: presentNotes(matching),
    };
  }
  const families = new Map<string, CatalogueField[]>();
  for (const item of fields) {
    const key = familyOf(item.name);
    families.set(key, [...(families.get(key) ?? []), item]);
  }
  const summaries = [...families.entries()]
    .map(([name, members]) => ({
      family: name,
      kinds: countBy(members.map(fieldKind)),
      mapping_types: [...new Set(members.flatMap(({ mapping_types: types }) => types))],
      metrics: members.filter(({ numeric }) => numeric).length,
    }))
    .filter(({ metrics, kinds }) => metrics > 0 || (kinds.dimension ?? 0) > 0)
    .sort((left, right) => right.metrics - left.metrics);
  return {
    index_patterns: getSourceIndexPatterns(context.source.esql),
    field_kinds: countBy(fields.map(fieldKind)),
    families_total: summaries.length,
    families: summaries.slice(0, MAX_FAMILIES).map(({ metrics, ...rest }) => rest),
    notes: presentNotes(fields),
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

/** Mapping, spread over 24 hours and 7 days, series count and top dimension values for one metric. */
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

  const mapping = (await getFields(context)).find(({ name }) => name === field);
  const mappingTypes = mapping?.mapping_types ?? [];
  // Percentiles only describe raw values for plain numbers and distribution types.
  const percentiles = !mappingTypes.some(
    (type) => type === 'aggregate_metric_double' || type === 'histogram'
  );
  const isCounter = counter || mapping?.metric_type === 'counter';
  const results: Record<string, unknown> = {
    field,
    mapping_types: mappingTypes,
    kind: mapping ? fieldKind(mapping) : 'unknown',
    notes: mapping ? fieldNotes(mapping) : [],
    dimensions,
    filter,
  };
  if (mappingTypes.includes('histogram')) {
    return { ...results, spread_error: 'ES|QL cannot aggregate histogram fields.' };
  }
  Object.assign(
    results,
    await settle(
      'spread',
      run(
        `WHERE @timestamp > NOW() - 7 days AND ${metric} IS NOT NULL${extra}
| STATS ${spreadAggregations(metric, '24h', '@timestamp > NOW() - 24 hours', percentiles)}, ${spreadAggregations(metric, '7d', undefined, percentiles)}
| LIMIT 1`
      )
    )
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
    const typical = percentiles ? `p50 = PERCENTILE(${metric}, 50)` : `avg = AVG(${metric})`;
    for (const [index, dim] of dims.entries()) {
      Object.assign(
        results,
        await settle(
          `top_values_${dimensions[index]}`,
          run(
            `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS samples = COUNT(${metric}), ${typical}, max = MAX(${metric}) BY ${dim}
| SORT samples DESC
| LIMIT 5`
          )
        )
      );
    }
    if (isCounter) {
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
