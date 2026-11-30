/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import { getFieldInventory, type InventoryContext, type InventoryField } from './field_inventory';
import type { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery, type QueryRow } from './run_query';
import { buildSafeQuery, getSourceIndexPatterns, toEsqlFieldName } from './safe_query';

const MAX_FAMILIES = 40;
const MAX_FAMILY_FIELDS = 60;
const MAX_PROFILES = 20;
const PROFILE_CONCURRENCY = 3;
const FIELD_NAME = /^[\w.@-]{1,300}$/;

// What ES|QL aggregations mean for each kind of field. Checked against ES|QL behavior, not docs.
export const FIELD_NOTES: Readonly<Record<string, string>> = {
  aggregate_metric_double:
    'Each document summarizes many raw values. COUNT gives the number of raw values, SUM their sum, AVG their mean. MIN and MAX are null unless the summary stores them. PERCENTILE is not a percentile of the raw values.',
  histogram: 'A distribution per document. ES|QL cannot aggregate it, PERCENTILE included.',
  exponential_histogram: 'A distribution per document. PERCENTILE accepts it.',
  tdigest: 'A distribution per document. PERCENTILE accepts it.',
  counter:
    'A running total per series. ES|QL rejects MIN, MAX, AVG and PERCENTILE on counter fields: convert first (EVAL v = TO_DOUBLE(field)). Activity is the increase per series over the window (MAX(v) - MIN(v) BY the series fields), not the raw value.',
  gauge: 'A point-in-time value. AVG, MAX and percentiles over samples are meaningful.',
  untyped:
    'The mapping does not say gauge or counter. A large increase_p95 next to a small spread suggests a counter.',
};

export interface CatalogueContext extends InventoryContext {
  budget: MetricsOnboardingBudget;
}

const familyOf = (name: string): string => {
  const parts = name.split('.');
  return parts.length >= 3 ? parts.slice(0, 2).join('.') : parts[0];
};

const fieldKind = ({ metric_type: metricType, dimension, numeric }: InventoryField) =>
  metricType ?? (dimension ? 'dimension' : numeric ? 'untyped_numeric' : 'keyword');

/** Keys into FIELD_NOTES that apply to a field. */
export const noteKeys = (field: InventoryField): string[] => [
  ...field.mapping_types.filter((type) => FIELD_NOTES[type]),
  ...(field.metric_type && FIELD_NOTES[field.metric_type] ? [field.metric_type] : []),
  ...(!field.metric_type && field.numeric && !field.dimension ? ['untyped'] : []),
];

const countBy = (values: string[]) =>
  values.reduce<Record<string, number>>((counts, value) => {
    counts[value] = (counts[value] ?? 0) + 1;
    return counts;
  }, {});

/** The notes for the keys present in a set of fields, each text once. */
export const presentNotes = (fields: InventoryField[]) =>
  Object.fromEntries([...new Set(fields.flatMap(noteKeys))].map((key) => [key, FIELD_NOTES[key]]));

const fieldLine = (field: InventoryField) => ({
  name: field.name,
  ...(toEsqlFieldName(field.name) !== field.name ? { esql_name: toEsqlFieldName(field.name) } : {}),
  type: field.mapping_types.join('|'),
  kind: fieldKind(field),
  ...(field.rate_field ? { rate_field: field.rate_field } : {}),
  ...(field.steady_value !== undefined ? { steady_value: field.steady_value } : {}),
});

/** Compact family summary: counts per kind and mapping types, metrics-heavy families first. */
export const summarizeFamilies = (fields: InventoryField[]) => {
  const families = new Map<string, InventoryField[]>();
  for (const field of fields) {
    const key = familyOf(field.name);
    families.set(key, [...(families.get(key) ?? []), field]);
  }
  const summaries = [...families.entries()]
    .map(([name, members]) => ({
      family: name,
      kinds: countBy(members.map(fieldKind)),
      types: [...new Set(members.flatMap(({ mapping_types: types }) => types))],
      metrics: members.filter(({ numeric, dimension }) => numeric && !dimension).length,
    }))
    .filter(({ metrics, kinds }) => metrics > 0 || (kinds.dimension ?? 0) > 0)
    .sort((left, right) => right.metrics - left.metrics);
  return {
    families_total: summaries.length,
    families: summaries.slice(0, MAX_FAMILIES).map(({ metrics, ...rest }) => rest),
  };
};

/** With family: that family's fields. With field: one field and its notes. Otherwise the summary. */
export const getMetricCatalogue = async (
  context: CatalogueContext,
  { family, field }: { family?: string; field?: string } = {}
) => {
  const { fields } = await getFieldInventory(context);
  if (field) {
    const match = fields.find(({ name }) => name === field);
    return match
      ? { ...fieldLine(match), notes: noteKeys(match).map((key) => FIELD_NOTES[key]) }
      : { field, error: 'No live field has this name (it may have been pruned).' };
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
      fields: metricsFirst.slice(0, MAX_FAMILY_FIELDS).map(fieldLine),
    };
  }
  return {
    index_patterns: getSourceIndexPatterns(context.source.esql),
    ...summarizeFamilies(fields),
    notes: presentNotes(fields),
  };
};

const quote = (field: string): string => {
  if (!FIELD_NAME.test(field)) {
    throw new Error(`Unsupported field name: ${field}`);
  }
  return `\`${field}\``;
};

const round = (value: unknown) =>
  typeof value === 'number' ? Number(value.toPrecision(4)) : (value ?? null);

export interface ProfileRequest {
  field: string;
  dimensions?: string[];
  filter?: string;
}

/**
 * One compact card per metric, computed server side: mapping, spread over 24 hours (and p95 over
 * 7 days), its datasets, series count, and for counters the increase per 5 minutes per series.
 */
export const profileMetrics = async (context: CatalogueContext, requests: ProfileRequest[]) => {
  const { fields } = await getFieldInventory(context);
  const byName = new Map(fields.map((field) => [field.name, field]));
  const run = async (pipeline: string): Promise<QueryRow | undefined> =>
    (
      await runBudgetedQuery({
        esClient: context.esClient,
        query: buildSafeQuery(context.source.esql, pipeline),
        budget: context.budget,
        signal: context.signal,
      })
    ).rows[0];

  const profile = async ({ field, dimensions = [], filter }: ProfileRequest) => {
    const mapping = byName.get(field);
    if (!mapping) {
      return { field, error: 'No live field has this name (it may have been pruned).' };
    }
    const types = mapping.mapping_types;
    if (types.includes('histogram')) {
      return {
        field,
        type: types.join('|'),
        notes: noteKeys(mapping),
        error: 'Not aggregatable in ES|QL.',
      };
    }
    const metric = quote(field);
    const dims = dimensions.slice(0, 4).map(quote);
    const extra = filter ? ` AND (${filter})` : '';
    // Percentiles describe raw values only for plain numbers and distribution types.
    const percentiles = !types.includes('aggregate_metric_double');
    const isCounter = mapping.metric_type === 'counter';
    // Counter fields need a conversion before any aggregation but COUNT accepts them.
    const value = isCounter ? `TO_DOUBLE(${metric})` : metric;
    const window24h = '@timestamp > NOW() - 24 hours';
    const card: Record<string, unknown> = {
      field,
      type: types.join('|'),
      kind: fieldKind(mapping),
      notes: noteKeys(mapping),
      ...(mapping.rate_field ? { rate_field: mapping.rate_field } : {}),
    };
    try {
      const spread = await run(
        `WHERE @timestamp > NOW() - 7 days AND ${metric} IS NOT NULL${extra}
| STATS samples = COUNT(${value}) WHERE ${window24h}, lo = MIN(${value}) WHERE ${window24h}, hi = MAX(${value}) WHERE ${window24h}, ${
          percentiles
            ? `p50 = PERCENTILE(${value}, 50) WHERE ${window24h}, p95 = PERCENTILE(${value}, 95) WHERE ${window24h}, p95_7d = PERCENTILE(${value}, 95)`
            : `mean = AVG(${value}) WHERE ${window24h}, mean_7d = AVG(${value})`
        }, datasets = VALUES(data_stream.dataset) WHERE ${window24h}
| LIMIT 1`
      );
      for (const [key, cell] of Object.entries(spread ?? {})) {
        card[key] = key === 'datasets' ? [cell].flat().slice(0, 3) : round(cell);
      }
    } catch (error) {
      card.error = error instanceof Error ? error.message : String(error);
      return card;
    }
    if (dims.length > 0) {
      try {
        const series = await run(
          `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS n = COUNT(${value}) BY ${dims.join(', ')}
| STATS series = COUNT(*)
| LIMIT 1`
        );
        card.series_1h = series?.series ?? 0;
      } catch (error) {
        card.series_error = error instanceof Error ? error.message : String(error);
      }
      if (isCounter || !mapping.metric_type) {
        try {
          const increase = await run(
            `WHERE @timestamp > NOW() - 24 hours AND ${metric} IS NOT NULL${extra}
| STATS increase = MAX(${value}) - MIN(${value}) BY bucket = BUCKET(@timestamp, 5 minutes), ${dims.join(', ')}
| STATS increase_p50 = PERCENTILE(increase, 50), increase_p95 = PERCENTILE(increase, 95)
| LIMIT 1`
          );
          card.increase_per_5m = {
            p50: round(increase?.increase_p50),
            p95: round(increase?.increase_p95),
          };
        } catch {
          // Not every numeric type supports MAX - MIN; the card stays without it.
        }
      }
    }
    return card;
  };

  const limit = pLimit(PROFILE_CONCURRENCY);
  return {
    cards: await Promise.all(
      requests.slice(0, MAX_PROFILES).map((request) => limit(() => profile(request)))
    ),
    ...(requests.length > MAX_PROFILES ? { skipped: requests.length - MAX_PROFILES } : {}),
  };
};
