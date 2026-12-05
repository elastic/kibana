/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { conditionSchema } from '@kbn/streamlang';
import type { Feature } from './feature';
import { MAX_ID_LENGTH, MAX_TEXT_LENGTH } from './significant_events/constants';

/** Feature type of a stored metric measurement definition. */
export const METRIC_DEFINITION_FEATURE_TYPE = 'metric_definition' as const;
export const METRIC_DEFINITION_SCHEMA_VERSION = 1 as const;
/** Ids end with this token so feature slug matching never strips the hash. */
export const METRIC_DEFINITION_ID_SUFFIX = '_def' as const;

const MAX_FIELD_LENGTH = 512;
export const metricDefinitionSchema = lazySchema(() => {
  const fieldName = z.string().min(1).max(MAX_FIELD_LENGTH);
  const shortText = z.string().max(MAX_ID_LENGTH);

  const unitSchema = z.enum([
    'ns',
    'us',
    'ms',
    's',
    'bytes',
    'ratio',
    'percent',
    'count',
    'count_per_s',
    'bytes_per_s',
    'celsius',
    'other',
  ]);

  const readSchema = z.object({
    query_mode: z.enum(['TS', 'FROM']),
    recipe: z.enum([
      'rate',
      'increase',
      'delta_sum',
      'gauge',
      'percentile',
      'histogram_count_rate',
      'histogram_sum_rate',
      'inverse_success_ratio',
      'state_match',
    ]),
    percentile: z.number().min(1).max(99.9).optional(),
    histogram_conversion: z.literal('TO_EXPONENTIAL_HISTOGRAM').optional(),
    gauge_agg: z.enum(['avg', 'max', 'min']).optional(),
    state_values: z.array(z.string().max(64)).max(10).optional(),
  });

  const checkSchema = z.enum(['pass', 'fail', 'skipped']);

  return z.object({
    schema_version: z.literal(METRIC_DEFINITION_SCHEMA_VERSION),
    origin: z.enum(['catalog', 'agent']),
    /** Catalog signal id for a binding; null for an agent-made definition. */
    catalog_signal: shortText.nullable(),
    catalog_version: z.string().max(32).nullable(),
    /** Stable signal name: the catalog id, or the agent's dotted name. */
    signal: z
      .string()
      .min(3)
      .max(128)
      .regex(/^[a-z0-9_.]+$/),
    symptom_class: z.enum(['errors', 'latency', 'traffic', 'saturation', 'availability']),
    direction: z.enum(['higher_is_worse', 'lower_is_worse', 'both']),
    entity: z.object({
      type: z.enum(['service', 'dependency', 'source']),
      name_field: fieldName.nullable(),
    }),
    native_entity: z
      .object({
        type: z.enum(['host', 'container', 'node', 'pod', 'volume']),
        name_field: fieldName,
      })
      .nullable(),
    details_fields: z.array(fieldName).max(10),
    data_stream: z.string().max(1024).nullable(),
    field: fieldName,
    mapping_type: shortText,
    metric_type: z.enum([
      'counter',
      'gauge',
      'histogram',
      'exponential_histogram',
      'summary',
      'state',
      'other',
    ]),
    counter_kind: z.enum(['cumulative', 'delta']).nullable(),
    counter_kind_basis: shortText.nullable(),
    temporality: z.enum(['cumulative', 'delta']).nullable(),
    unit: unitSchema,
    unit_source: z.enum(['mapping', 'catalog', 'inferred', 'agent', 'none']),
    unit_class: z.enum(['latency', 'count', 'ratio', 'bytes', 'other']),
    /** Multiply the read value by this to reach `unit`. */
    scale: z.number().positive().max(1e12),
    bounded: z.boolean(),
    read: readSchema,
    series_split: z.array(fieldName).max(10),
    series_key: z.array(fieldName).max(5),
    combine_series: z.enum(['sum', 'avg', 'max', 'min', 'merge_distribution', 'none']),
    zero_fill: z.boolean(),
    /** Id of the definition this one is divided by (errors over requests). */
    ratio_of: shortText.nullable(),
    /** Field this one is divided by inside the same document (used over capacity). */
    ratio_denominator_field: fieldName.nullable(),
    /** A streamlang condition, never ES|QL text. */
    filters: conditionSchema.nullable(),
    agent: z
      .object({
        why: z.string().max(1000),
        run_id: shortText,
        model: shortText.nullable(),
      })
      .nullable(),
    checks: z.record(z.string().max(64), checkSchema),
    preview_record: z
      .object({
        from: z.string().max(64),
        to: z.string().max(64),
        entities: z.number().int().min(0),
        minutes_with_value: z.number().min(0).max(1),
        passed: z.boolean(),
      })
      .nullable(),
    produced_by: z.object({ code_version: shortText, at: z.string().max(64) }),
  });
});

export type MetricDefinition = z.infer<typeof metricDefinitionSchema>;

export type ParsedMetricDefinition =
  | { ok: true; id: string; sourceId: string; definition: MetricDefinition }
  | { ok: false; id: string; reason: string };

/** Parses a stored `metric_definition` feature; never throws, returns a reason instead. */
export const parseMetricDefinition = (feature: Feature): ParsedMetricDefinition => {
  if (feature.type !== METRIC_DEFINITION_FEATURE_TYPE) {
    return { ok: false, id: feature.id, reason: `feature type is ${feature.type}` };
  }
  const version = feature.properties?.schema_version;
  if (version !== METRIC_DEFINITION_SCHEMA_VERSION) {
    return { ok: false, id: feature.id, reason: `unsupported schema_version ${String(version)}` };
  }
  const result = metricDefinitionSchema.safeParse(feature.properties);
  if (!result.success) {
    const reason = result.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
      .slice(0, MAX_TEXT_LENGTH);
    return { ok: false, id: feature.id, reason };
  }
  return { ok: true, id: feature.id, sourceId: feature.source_id, definition: result.data };
};
