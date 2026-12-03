/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { Condition } from '@kbn/streamlang';
import type { MetricDefinition } from '@kbn/significant-events-schema';
import { METRIC_DEFINITION_ID_SUFFIX } from '@kbn/significant-events-schema';
import type {
  CatalogEntry,
  CatalogFilter,
  CatalogKnownField,
  SignalCatalog,
} from '../catalog/load_catalog';
import type { FieldFacts, Unit } from '../field_facts/describe_field';
import { canonicalName, conventionNameVariants } from '../field_facts/names';

export interface SkippedBinding {
  signal: string;
  field: string;
  reason: string;
}

export interface BindingResult {
  definitions: MetricDefinition[];
  skipped: SkippedBinding[];
}

/** Returns the stable id of a definition from what makes it distinct. */
export const definitionId = (definition: MetricDefinition): string => {
  const key = JSON.stringify([
    definition.signal,
    definition.field,
    definition.entity.name_field,
    definition.series_key,
    definition.filters,
  ]);
  return `md_${createHash('sha256').update(key).digest('hex').slice(0, 16)}${METRIC_DEFINITION_ID_SUFFIX}`;
};

const TIME_IN_MS: Readonly<Record<string, number>> = { ns: 1e-6, us: 1e-3, ms: 1, s: 1000 };
/** Returns the factor from a convention unit to the catalog signal's unit, or 1. */
const scaleTo = (fromUcum: string, to: Unit): number => {
  if (TIME_IN_MS[fromUcum] !== undefined && TIME_IN_MS[to] !== undefined) {
    return TIME_IN_MS[fromUcum] / TIME_IN_MS[to];
  }
  if (fromUcum === '%' && to === 'ratio') return 0.01;
  return 1;
};

const unitClassOf = (unit: Unit): MetricDefinition['unit_class'] => {
  if (TIME_IN_MS[unit] !== undefined) return 'latency';
  if (unit === 'count' || unit === 'count_per_s') return 'count';
  if (unit === 'ratio' || unit === 'percent') return 'ratio';
  if (unit === 'bytes' || unit === 'bytes_per_s') return 'bytes';
  return 'other';
};

const findDimension = (
  dimensions: readonly string[],
  names: readonly string[]
): string | undefined => {
  for (const name of names) {
    const wanted = canonicalName(name);
    const match = dimensions.find((dimension) => canonicalName(dimension) === wanted);
    if (match) return match;
  }
  return undefined;
};

const datasetMatches = (known: CatalogKnownField, facts: FieldFacts): boolean =>
  !known.dataset ||
  facts.data_stream.includes(`-${known.dataset}-`) ||
  facts.data_stream === known.dataset;

/** Converts a catalog filter into a streamlang condition on the source's own dimension names. */
const NUMERIC_DIMENSION_TYPES = new Set([
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'unsigned_long',
]);

/** Casts a comparison value to the dimension's mapping type; undefined when it cannot be. */
const castValue = (value: string | number, numeric: boolean): string | number | undefined => {
  if (!numeric) return String(value);
  const asNumber = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(asNumber) ? asNumber : undefined;
};

const resolveFilter = (
  filter: CatalogFilter | null,
  dimensions: readonly string[],
  dimensionTypes: Readonly<Record<string, string>> = {}
): { condition: Condition | null } | { missing: string } => {
  if (!filter) return { condition: null };
  const parts = 'any_of' in filter ? filter.any_of : [filter];
  const resolved: Condition[] = [];
  let missingRequired: string | undefined;
  for (const part of parts) {
    const field = findDimension(dimensions, [part.field]);
    if (!field) {
      if (!part.optional) missingRequired ??= part.field;
      continue;
    }
    const numeric = NUMERIC_DIMENSION_TYPES.has(dimensionTypes[field] ?? '');
    const cast = (values: ReadonlyArray<string | number>) => [
      ...new Set(
        values.map((value) => castValue(value, numeric)).filter((value) => value !== undefined)
      ),
    ];
    if (part.in)
      resolved.push({ or: cast(part.in).map((value) => ({ field, eq: value })) } as Condition);
    else if (part.not_in) {
      resolved.push({
        not: { or: cast(part.not_in).map((value) => ({ field, eq: value })) },
      } as Condition);
    } else if (part.gte !== undefined) {
      // Status codes stored as keywords compare by their class digit (5xx starts with "5").
      const classDigit =
        part.gte % 100 === 0 && part.gte >= 100 && part.gte < 1000
          ? String(part.gte / 100)
          : undefined;
      if (numeric || classDigit === undefined) resolved.push({ field, gte: part.gte } as Condition);
      else {
        resolved.push({
          or: Array.from({ length: 10 - Number(classDigit) }, (_, i) => ({
            field,
            startsWith: String(Number(classDigit) + i),
          })),
        } as Condition);
      }
    } else if (part.exists) resolved.push({ field, exists: true } as Condition);
  }
  if (resolved.length === 0) {
    // An any_of filter needs one of its parts; a single required condition must resolve.
    if ('any_of' in filter || missingRequired)
      return { missing: missingRequired ?? parts[0].field };
    return { condition: null };
  }
  if (resolved.length === 1) return { condition: resolved[0] };
  return { condition: { or: resolved } as Condition };
};

const readFor = (
  entry: CatalogEntry,
  known: CatalogKnownField,
  facts: FieldFacts
):
  | { read: MetricDefinition['read']; scale: number; direction?: MetricDefinition['direction'] }
  | { reason: string } => {
  const histogram =
    facts.metric_type === 'histogram' || facts.metric_type === 'exponential_histogram';
  const conversion =
    facts.mapping_type === 'histogram'
      ? ({ histogram_conversion: 'TO_EXPONENTIAL_HISTOGRAM' } as const)
      : {};
  const mode = facts.time_series ? 'TS' : 'FROM';
  const { measure } = entry;
  switch (measure.kind) {
    case 'percentile':
      if (!histogram) return { reason: 'percentile needs a histogram' };
      return {
        read: { query_mode: mode, recipe: 'percentile', percentile: measure.p, ...conversion },
        scale: scaleTo(known.unit, entry.unit),
      };
    case 'rate':
    case 'increase': {
      const perMinute = measure.kind === 'increase';
      if (histogram) {
        return {
          read: { query_mode: mode, recipe: 'histogram_count_rate', ...conversion },
          scale: perMinute ? 60 : 1,
        };
      }
      if (facts.metric_type !== 'counter') return { reason: `${measure.kind} needs a counter` };
      if (facts.counter_kind === 'delta') {
        return { read: { query_mode: 'FROM', recipe: 'delta_sum' }, scale: perMinute ? 1 : 1 / 60 };
      }
      if (!facts.time_series)
        return { reason: 'a cumulative counter rate needs a time series mapping' };
      return { read: { query_mode: 'TS', recipe: perMinute ? 'increase' : 'rate' }, scale: 1 };
    }
    case 'histogram_sum_rate':
      if (!histogram) return { reason: 'histogram_sum_rate needs a histogram' };
      return { read: { query_mode: mode, recipe: 'histogram_sum_rate', ...conversion }, scale: 1 };
    case 'inverse_success_ratio':
      return { read: { query_mode: 'FROM', recipe: 'inverse_success_ratio' }, scale: 1 };
    case 'state_match':
      if (known.bad_below !== undefined) {
        return {
          read: { query_mode: mode, recipe: 'gauge', gauge_agg: 'min' },
          scale: 1,
          direction: 'lower_is_worse',
        };
      }
      return {
        read: { query_mode: 'FROM', recipe: 'state_match', state_values: [...measure.values] },
        scale: 1,
      };
    case 'value':
      if (known.as === 'rate') {
        if (facts.metric_type !== 'counter' || !facts.time_series)
          return { reason: 'rate needs a counter' };
        return {
          read: { query_mode: 'TS', recipe: 'rate' },
          scale: known.unit === 'ns' ? 1e-9 : 1,
        };
      }
      if (facts.metric_type !== 'gauge' && facts.metric_type !== 'summary') {
        return { reason: 'a value measure needs a gauge' };
      }
      return {
        read: {
          query_mode: known.ratio_denominator ? 'FROM' : mode,
          recipe: 'gauge',
          gauge_agg: measure.agg,
        },
        scale: scaleTo(known.unit, entry.unit),
        // The OTel CPU utilization is per state: watch the idle share falling instead of computing 1 - idle.
        ...(known.inverse_of_state ? { direction: 'lower_is_worse' as const } : {}),
      };
  }
};

const stateFilter = (
  known: CatalogKnownField,
  dimensions: readonly string[]
): Condition | null | undefined => {
  const state = known.inverse_of_state ?? known.state;
  if (!state) return null;
  const field = findDimension(dimensions, ['state', 'system.cpu.state', 'system.memory.state']);
  return field ? ({ field, eq: state } as Condition) : undefined;
};

const bindOne = (
  catalog: SignalCatalog,
  entry: CatalogEntry,
  known: CatalogKnownField,
  facts: FieldFacts,
  allFacts: ReadonlyMap<string, FieldFacts>,
  producedBy: MetricDefinition['produced_by']
): MetricDefinition | SkippedBinding => {
  const skip = (reason: string): SkippedBinding => ({
    signal: entry.signal,
    field: facts.field,
    reason,
  });
  if (known.requires_dimension && !findDimension(facts.dimensions, [known.requires_dimension])) {
    return skip(`missing dimension ${known.requires_dimension}`);
  }
  const read = readFor(entry, known, facts);
  if ('reason' in read) return skip(read.reason);
  const filter = resolveFilter(entry.filter, facts.dimensions, facts.dimension_types);
  if ('missing' in filter) return skip(`missing filter dimension ${filter.missing}`);
  const state = stateFilter(known, facts.dimensions);
  if (state === undefined) return skip('missing state dimension');
  const filters =
    filter.condition && state
      ? ({ and: [filter.condition, state] } as Condition)
      : (filter.condition ?? state ?? null);

  let ratioDenominator: string | null = null;
  if (known.ratio_denominator) {
    const wanted = canonicalName(known.ratio_denominator);
    const denominator = [...allFacts.values()].find(
      (other) => canonicalName(other.field) === wanted
    );
    if (!denominator) return skip(`missing denominator ${known.ratio_denominator}`);
    ratioDenominator = denominator.field;
  }

  const entityField = findDimension(facts.dimensions, entry.entity.fields);
  const entity: MetricDefinition['entity'] = entityField
    ? { type: entry.entity.type, name_field: entityField }
    : { type: facts.entity.type, name_field: facts.entity.name_field };
  const nativeField = entry.native_entity
    ? findDimension(facts.dimensions, entry.native_entity.fields)
    : undefined;
  const nativeEntity: MetricDefinition['native_entity'] =
    entry.native_entity && nativeField
      ? { type: entry.native_entity.type, name_field: nativeField }
      : facts.native_entity;
  const seriesKey = entry.series_key
    .map((name) => findDimension(facts.dimensions, [name]))
    .filter((field): field is string => Boolean(field));
  const splitFromEntry = (entry.series_split ?? [])
    .map((name) => findDimension(facts.dimensions, [name]))
    .filter((field): field is string => Boolean(field));
  const seriesSplit = [...new Set([...splitFromEntry, ...facts.series_split])].filter(
    (field) => field !== entity.name_field && !seriesKey.includes(field)
  );
  const combine: MetricDefinition['combine_series'] =
    read.read.recipe === 'percentile' ||
    read.read.recipe === 'histogram_count_rate' ||
    read.read.recipe === 'histogram_sum_rate'
      ? 'merge_distribution'
      : (entry.combine_override ??
        (read.read.recipe === 'rate' ||
        read.read.recipe === 'increase' ||
        read.read.recipe === 'delta_sum'
          ? 'sum'
          : facts.combine === 'merge_distribution'
            ? 'max'
            : facts.combine));

  const definition: MetricDefinition = {
    schema_version: 1,
    origin: 'catalog',
    catalog_signal: entry.signal,
    catalog_version: catalog.catalog_version,
    signal: entry.signal,
    symptom_class: entry.symptom_class,
    direction: read.direction ?? entry.direction,
    entity,
    native_entity: nativeEntity,
    details_fields: nativeEntity ? [nativeEntity.name_field] : [],
    data_stream: facts.data_stream || null,
    field: facts.field,
    mapping_type: facts.mapping_type,
    metric_type: facts.metric_type,
    counter_kind: facts.counter_kind,
    counter_kind_basis: facts.counter_kind_basis,
    temporality: facts.temporality,
    unit: entry.unit,
    unit_source: 'catalog',
    unit_class: unitClassOf(entry.unit),
    // Observed values beat the convention: a percent field read for a ratio signal is scaled down.
    scale: facts.unit === 'percent' && entry.unit === 'ratio' ? read.scale * 0.01 : read.scale,
    bounded: entry.bounded,
    read: read.read,
    series_split: seriesSplit,
    series_key: seriesKey,
    combine_series: combine,
    zero_fill: entry.symptom_class === 'errors' && read.read.recipe !== 'gauge',
    ratio_of: null,
    ratio_denominator_field: ratioDenominator,
    filters,
    agent: null,
    checks: {},
    preview_record: null,
    produced_by: producedBy,
  };
  return definition;
};

/**
 * Binds catalog signals to a source's fields by convention name, whatever the dataset is called.
 * Facts come from part B; the result holds no rule and no threshold.
 */
export const buildBindings = (
  catalog: SignalCatalog,
  facts: readonly FieldFacts[],
  producedBy: MetricDefinition['produced_by']
): BindingResult => {
  const byCanonical = new Map<string, FieldFacts[]>();
  for (const item of facts) {
    const key = canonicalName(item.field);
    byCanonical.set(key, [...(byCanonical.get(key) ?? []), item]);
  }
  const byField = new Map(facts.map((item) => [item.field, item]));
  const definitions: MetricDefinition[] = [];
  const skipped: SkippedBinding[] = [];

  for (const entry of catalog.entries) {
    for (const known of entry.known_fields) {
      const variants = conventionNameVariants(known.name, known.unit, known.metric_type);
      const matches = variants.flatMap((variant) => byCanonical.get(variant) ?? []);
      for (const match of new Set(matches)) {
        if (!datasetMatches(known, match)) continue;
        const result = bindOne(catalog, entry, known, match, byField, producedBy);
        if ('reason' in result) skipped.push(result);
        else definitions.push(result);
      }
    }
  }

  // Ids, then ratio pairs: an error signal points at its request signal on the same field and entity.
  const withIds = definitions.map((definition) => ({ id: definitionId(definition), definition }));
  const unique = new Map(withIds.map((item) => [item.id, item]));
  for (const { definition } of unique.values()) {
    const entry = catalog.entries.find(({ signal }) => signal === definition.catalog_signal);
    if (!entry?.ratio_pair) continue;
    const pair = [...unique.values()].find(
      (other) =>
        other.definition.catalog_signal === entry.ratio_pair &&
        other.definition.field === definition.field &&
        other.definition.entity.name_field === definition.entity.name_field
    );
    definition.ratio_of = pair?.id ?? null;
  }
  return { definitions: [...unique.values()].map(({ definition }) => definition), skipped };
};
