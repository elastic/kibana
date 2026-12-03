/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import {
  COUNTER_AGGREGATION,
  getCounterTemporality,
  type CounterTemporality,
} from './counter_temporality';
import { getFieldInventory, type InventoryContext, type InventoryField } from './field_inventory';
import { groupFamilies, matchesFamily, subfamilies } from './metric_families';
import { findSplittingDimensions } from './proposal_query';
import type { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery, type QueryRow } from './run_query';
import { buildSafeQuery, getSourceIndexPatterns, toEsqlFieldName } from './safe_query';

const MAX_FAMILIES = 40;
const MAX_FAMILY_LINES = 400;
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
    'ES|QL rejects MIN, MAX, AVG, SUM and PERCENTILE on counter fields until converted with TO_DOUBLE. Cumulative or delta decides the aggregation; catalogue fields and profile cards give temporality and aggregation from the data. Never MAX minus MIN. COUNT of an unconverted counter can return no rows at all.',
  gauge: 'A point-in-time value. AVG, MAX and percentiles over samples are meaningful.',
  untyped:
    'The mapping does not say gauge or counter. A large increase_p95 next to a small spread suggests a counter.',
};

export interface CatalogueContext extends InventoryContext {
  budget: MetricsOnboardingBudget;
}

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

const counterFacts = (temporality?: CounterTemporality) =>
  temporality
    ? {
        temporality: temporality.temporality,
        aggregation: COUNTER_AGGREGATION[temporality.temporality],
      }
    : {};

const fieldLine = (field: InventoryField, temporality?: CounterTemporality) => ({
  name: field.name,
  ...(toEsqlFieldName(field.name) !== field.name ? { esql_name: toEsqlFieldName(field.name) } : {}),
  type: field.mapping_types.join('|'),
  kind: fieldKind(field),
  ...(field.rate_field ? { rate_field: field.rate_field } : {}),
  ...(field.steady_value !== undefined ? { steady_value: field.steady_value } : {}),
  ...counterFacts(temporality),
});

/**
 * Compact family summary: names grouped by their leading tokens (dots and underscores alike), with
 * a metric count, kinds and mapping types. Largest and most varied families first.
 */
export const summarizeFamilies = (fields: InventoryField[]) => {
  const byName = new Map(fields.map((field) => [field.name, field]));
  const summaries = [...groupFamilies(fields.map(({ name }) => name)).entries()]
    .map(([family, names]) => {
      const members = names.flatMap((name) => byName.get(name) ?? []);
      const kinds = countBy(members.map(fieldKind));
      return {
        family,
        metrics: members.filter(({ numeric, dimension }) => numeric && !dimension).length,
        kinds,
        types: [...new Set(members.flatMap(({ mapping_types: types }) => types))],
      };
    })
    .filter(({ metrics, kinds }) => metrics > 0 || (kinds.dimension ?? 0) > 0)
    .sort(
      (left, right) =>
        right.metrics - left.metrics ||
        Object.keys(right.kinds).length - Object.keys(left.kinds).length
    );
  // Every family, one line each, so the agent never needs a family call just to learn what exists (F4).
  return {
    families_total: summaries.length,
    families: summaries
      .slice(0, MAX_FAMILY_LINES)
      .map(
        ({ family, metrics, kinds }) =>
          `${family}: ${metrics} metrics (${Object.entries(kinds)
            .map(([kind, count]) => `${kind} ${count}`)
            .join(', ')})`
      ),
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
    if (!match) {
      return { field, error: 'No live field has this name (it may have been pruned).' };
    }
    const temporality = await getCounterTemporality(context, [match.name]);
    return {
      ...fieldLine(match, temporality.get(match.name)),
      notes: noteKeys(match).map((key) => FIELD_NOTES[key]),
    };
  }
  if (family) {
    const matching = fields.filter(({ name }) => matchesFamily(name, family));
    const shown = [...matching]
      .sort((left, right) => Number(right.numeric) - Number(left.numeric))
      .slice(0, MAX_FAMILY_FIELDS);
    const temporality = await getCounterTemporality(
      context,
      shown.map(({ name }) => name)
    );
    return {
      family,
      total: matching.length,
      ...(matching.length > MAX_FAMILY_FIELDS
        ? {
            truncated: true,
            sub_families: subfamilies(
              matching.map(({ name }) => name),
              family,
              MAX_FAMILIES
            ),
          }
        : {}),
      fields: shown.map((line) => fieldLine(line, temporality.get(line.name))),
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
 * 7 days), its datasets, entities and the dimensions that still split them, and for counters
 * their temporality, the right aggregation and the rate per entity.
 */
export const profileMetrics = async (context: CatalogueContext, requests: ProfileRequest[]) => {
  const { fields } = await getFieldInventory(context);
  const byName = new Map(fields.map((field) => [field.name, field]));
  const run = async (
    pipeline: string,
    { timeSeries = false }: { timeSeries?: boolean } = {}
  ): Promise<QueryRow | undefined> =>
    (
      await runBudgetedQuery({
        esClient: context.esClient,
        query: buildSafeQuery(context.source.esql, pipeline, { timeSeries }),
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
    if (isCounter) {
      const temporality = (await getCounterTemporality(context, [field])).get(field);
      Object.assign(card, counterFacts(temporality));
      if (temporality) {
        card.temporality_evidence =
          temporality.basis === 'mapping'
            ? 'No series changed in the last 10 minutes; cumulative from the counter mapping.'
            : `${temporality.series_monotonic} of ${temporality.series_checked} changing series only grew over 10 minutes.`;
      }
      // Per entity: increase per second for cumulative counters, amount per second for delta ones.
      const by = dims.length > 0 ? ` BY ${dims.join(', ')}` : '';
      try {
        const rate =
          temporality?.temporality === 'cumulative'
            ? await run(
                `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS rate = SUM(RATE(${metric}))${by}
| STATS rate_per_s_p50 = PERCENTILE(rate, 50), rate_per_s_p95 = PERCENTILE(rate, 95), entities = COUNT(*)
| LIMIT 1`,
                { timeSeries: true }
              )
            : temporality?.temporality === 'delta'
              ? await run(
                  `WHERE @timestamp > NOW() - 1 hour AND ${metric} IS NOT NULL${extra}
| STATS amount = SUM(${value})${by}
| EVAL rate = amount / 3600
| STATS rate_per_s_p50 = PERCENTILE(rate, 50), rate_per_s_p95 = PERCENTILE(rate, 95), entities = COUNT(*)
| LIMIT 1`
                )
              : undefined;
        if (rate) {
          card.rate_per_entity_1h = {
            p50: round(rate.rate_per_s_p50),
            p95: round(rate.rate_per_s_p95),
            entities: rate.entities,
          };
        }
      } catch (error) {
        card.rate_error = error instanceof Error ? error.message : String(error);
      }
    }
    try {
      const { entities, splitting } = await findSplittingDimensions(context, {
        fields: [field],
        entityFields: dimensions.slice(0, 4),
        filter,
        windowMinutes: 60,
        budget: context.budget,
      });
      card.entities_1h = entities;
      // Dimensions that still split one entity into several series: group by them, filter or combine.
      card.splitting_dimensions = splitting
        .slice(0, 8)
        .map(({ dimension, max_values: values }) => `${dimension} (${values})`);
    } catch (error) {
      card.series_error = error instanceof Error ? error.message : String(error);
    }
    return card;
  };

  const limit = pLimit(PROFILE_CONCURRENCY);
  return {
    cards: await Promise.all(
      requests.slice(0, MAX_PROFILES).map((request) =>
        // One bad request (an unsupported field name) must not fail the other cards.
        limit(() =>
          profile(request).catch((error) => ({
            field: request.field,
            error: error instanceof Error ? error.message : String(error),
          }))
        )
      )
    ),
    ...(requests.length > MAX_PROFILES ? { skipped: requests.length - MAX_PROFILES } : {}),
  };
};
