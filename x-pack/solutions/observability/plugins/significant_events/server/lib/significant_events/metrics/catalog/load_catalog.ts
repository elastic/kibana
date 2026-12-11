/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import catalogV1 from './catalog_v1.json';

const catalogSchema = lazySchema(() => {
  const symptomClassSchema = z.enum(['errors', 'latency', 'traffic', 'saturation', 'availability']);
  const directionSchema = z.enum(['higher_is_worse', 'lower_is_worse', 'both']);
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
  const entityTypeSchema = z.enum(['service', 'dependency', 'source']);
  const nativeEntityTypeSchema = z.enum(['host', 'container', 'node', 'pod', 'volume']);
  const fieldName = z.string().min(1).max(256);
  const scalar = z.union([z.string().max(128), z.number()]);

  const conditionSchema = z.object({
    field: fieldName,
    in: z.array(scalar).max(20).optional(),
    not_in: z.array(scalar).max(20).optional(),
    gte: z.number().optional(),
    exists: z.boolean().optional(),
    /** When true, a source without this dimension still binds, unfiltered. */
    optional: z.boolean().optional(),
  });

  const filterSchema = z.union([
    conditionSchema,
    z.object({ any_of: z.array(conditionSchema).min(1).max(5) }),
  ]);

  const measureSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('percentile'), p: z.number().min(1).max(99.9) }),
    z.object({ kind: z.literal('rate') }),
    z.object({ kind: z.literal('increase') }),
    z.object({ kind: z.literal('histogram_sum_rate') }),
    z.object({ kind: z.literal('inverse_success_ratio') }),
    z.object({ kind: z.literal('value'), agg: z.enum(['avg', 'max', 'min']) }),
    z.object({
      kind: z.literal('state_match'),
      values: z.array(z.string().max(64)).min(1).max(10),
    }),
  ]);

  const knownFieldSchema = z.object({
    convention: z.enum(['otel', 'ecs']),
    name: fieldName,
    /** Unit as the convention states it (UCUM style, for example `s`, `ms`, `By`, `1`). */
    unit: z.string().min(1).max(32),
    metric_type: z.enum(['counter', 'gauge', 'histogram', 'summary', 'state']),
    dataset: z.string().max(128).optional(),
    requires_dimension: fieldName.optional(),
    ratio_denominator: fieldName.optional(),
    inverse_of_state: z.string().max(64).optional(),
    state: z.string().max(64).optional(),
    bad_below: z.number().optional(),
    as: z.enum(['rate']).optional(),
  });

  const entrySchema = z.object({
    signal: z
      .string()
      .min(3)
      .max(128)
      .regex(/^[a-z0-9_.]+$/),
    symptom_class: symptomClassSchema,
    direction: directionSchema,
    unit: unitSchema,
    bounded: z.boolean(),
    measure: measureSchema,
    known_fields: z.array(knownFieldSchema).min(1).max(10),
    entity: z.object({ type: entityTypeSchema, fields: z.array(fieldName).min(1).max(5) }),
    native_entity: z
      .object({ type: nativeEntityTypeSchema, fields: z.array(fieldName).min(1).max(5) })
      .optional(),
    series_split: z.array(fieldName).max(5).optional(),
    combine_override: z.enum(['sum', 'avg', 'max']).optional(),
    series_key: z.array(fieldName).max(5),
    ratio_pair: z.string().max(128).nullable(),
    filter: filterSchema.nullable(),
    sources: z.array(z.string().max(64)).min(1).max(5),
  });

  return z.object({
    catalog_version: z.string().regex(/^\d{4}\.\d{1,2}\.\d+$/),
    sources: z.record(
      z.string(),
      z.object({ kind: z.string().max(64), ref: z.string().min(1).max(512) })
    ),
    entries: z.array(entrySchema).min(1).max(500),
  });
});

export type SignalCatalog = z.infer<typeof catalogSchema>;
export type CatalogEntry = SignalCatalog['entries'][number];
export type CatalogKnownField = CatalogEntry['known_fields'][number];
export type CatalogFilter = NonNullable<CatalogEntry['filter']>;
export type CatalogMeasure = CatalogEntry['measure'];

/** Returns the reasons a parsed catalog breaks its cross-entry rules; empty when valid. */
export const findCatalogProblems = (catalog: SignalCatalog): string[] => {
  const problems: string[] = [];
  const signals = new Set<string>();
  for (const entry of catalog.entries) {
    if (signals.has(entry.signal)) problems.push(`duplicate signal ${entry.signal}`);
    signals.add(entry.signal);
    const names = entry.known_fields.map(({ convention, name }) => `${convention}:${name}`);
    if (new Set(names).size !== names.length) {
      problems.push(`duplicate known_fields in ${entry.signal}`);
    }
    for (const source of entry.sources) {
      if (!catalog.sources[source]) problems.push(`${entry.signal} cites unknown source ${source}`);
    }
  }
  for (const entry of catalog.entries) {
    if (entry.ratio_pair !== null && !signals.has(entry.ratio_pair)) {
      problems.push(`${entry.signal} ratio_pair ${entry.ratio_pair} does not resolve`);
    }
    if (entry.ratio_pair !== null && entry.symptom_class !== 'errors') {
      problems.push(`${entry.signal} has a ratio_pair but is not an errors signal`);
    }
  }
  return problems;
};

/** Parses and checks catalog data; throws with every problem when it is invalid. */
export const parseCatalog = (data: unknown): SignalCatalog => {
  const catalog = catalogSchema.parse(data);
  const problems = findCatalogProblems(catalog);
  if (problems.length > 0) {
    throw new Error(`Invalid signal catalog: ${problems.join('; ')}`);
  }
  return catalog;
};

let loaded: SignalCatalog | undefined;

/** Returns the built-in signal catalog, parsed and checked once. */
export const loadCatalog = (): SignalCatalog => {
  loaded ??= parseCatalog(catalogV1);
  return loaded;
};
