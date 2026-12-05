/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getCounterTemporality, type Temporality } from './counter_temporality';
import { getFieldInventory, type InventoryField } from './field_inventory';
import { describeKnownDefinitions } from './known_knowledge';
import type { CatalogueContext } from './metric_catalogue';
import { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery } from './run_query';
import { buildSafeQuery } from './safe_query';

const FIELD_NAME = /^[\w.@-]{1,300}$/;
const MAX_SPLIT_DIMENSIONS = 60;
const SPLIT_QUERY_BUDGET_MS = 60_000;

export class ProposalQueryError extends Error {}

export type AggregationIntent = 'level' | 'rate' | 'ratio' | 'state';
export type Combine = 'sum' | 'max' | 'min' | 'avg';

export interface ProposalQueryInput {
  kind: 'spec' | 'known_definition' | 'esql';
  field?: string;
  aggregation_intent?: AggregationIntent;
  denominator_field?: string;
  filter?: string;
  across?: string[];
  combine?: Combine;
  signal?: string;
  esql_pipeline?: string;
  justification?: string;
}

export interface ResolvedProposalQuery {
  pipeline: string;
  /** The query reads the source as time series (TS), for per-series counter functions. */
  timeSeries: boolean;
  built_by: 'code' | 'known_definition' | 'agent';
  /** What code knew about the fields when it wrote the query. */
  facts?: Array<{ field: string; type: string; kind: string; temporality?: Temporality }>;
}

const quote = (field: string): string => {
  if (!FIELD_NAME.test(field)) {
    throw new ProposalQueryError(`Unsupported field name: ${field}`);
  }
  return `\`${field}\``;
};

interface FieldFacts {
  field: InventoryField;
  temporality?: Temporality;
}

const kindOf = ({ field, temporality }: FieldFacts) =>
  field.metric_type === 'counter'
    ? `${temporality ?? 'unknown'}_counter`
    : (field.metric_type ?? (field.numeric ? 'untyped' : 'non_numeric'));

interface Measure {
  expr: string;
  timeSeries: boolean;
  /** A delta amount over the window that a rate divides by the window's seconds. */
  perWindow?: boolean;
}

const COUNTER_UNKNOWN =
  'its temporality could not be detected from the data, so code cannot pick the aggregation. Profile it, or write the query with kind esql and a justification.';

/** The aggregation that gives one field's value for an intent, from its type and temporality. */
const measureFor = (
  facts: FieldFacts,
  intent: AggregationIntent,
  direction: 'higher_is_worse' | 'lower_is_worse'
): Measure => {
  const { field, temporality } = facts;
  const metric = quote(field.name);
  const types = field.mapping_types;
  if (types.includes('histogram')) {
    throw new ProposalQueryError(`${field.name} is a histogram, which ES|QL cannot aggregate.`);
  }
  if (!field.numeric) {
    throw new ProposalQueryError(`${field.name} is not numeric.`);
  }
  if (field.metric_type === 'counter') {
    if (intent === 'state') {
      throw new ProposalQueryError(
        `${field.name} is a counter; a state needs a gauge. Use rate for how fast it grows.`
      );
    }
    if (temporality === 'cumulative') {
      return intent === 'level'
        ? { expr: `SUM(INCREASE(${metric}))`, timeSeries: true }
        : { expr: `SUM(RATE(${metric}))`, timeSeries: true };
    }
    if (temporality === 'delta') {
      return {
        expr: `SUM(TO_DOUBLE(${metric}))`,
        timeSeries: false,
        perWindow: intent !== 'level',
      };
    }
    throw new ProposalQueryError(`${field.name} is a counter, but ${COUNTER_UNKNOWN}`);
  }
  if (intent === 'rate') {
    throw new ProposalQueryError(
      `${field.name} is not a counter, so it has no rate. Use level, or ratio over another metric.`
    );
  }
  if (types.includes('exponential_histogram') || types.includes('tdigest')) {
    return { expr: `PERCENTILE(${metric}, 95)`, timeSeries: false };
  }
  if (intent === 'state') {
    return {
      expr: direction === 'higher_is_worse' ? `MAX(${metric})` : `MIN(${metric})`,
      timeSeries: false,
    };
  }
  return { expr: `AVG(${metric})`, timeSeries: false };
};

// A ratio part: how fast a counter grows, or a gauge's level.
const ratioPart = (facts: FieldFacts, direction: 'higher_is_worse' | 'lower_is_worse') =>
  measureFor(facts, facts.field.metric_type === 'counter' ? 'rate' : 'level', direction);

/**
 * Builds the check query from a spec and the field facts. Counters are read per series: TS with
 * RATE or INCREASE for cumulative ones, SUM for delta ones. Series split by `across` are combined
 * per entity in a second step.
 */
export const buildSpecPipeline = ({
  numerator,
  denominator,
  intent,
  direction,
  entityFields,
  filter,
  across = [],
  combine,
  windowMinutes,
}: {
  numerator: FieldFacts;
  denominator?: FieldFacts;
  intent: AggregationIntent;
  direction: 'higher_is_worse' | 'lower_is_worse';
  entityFields: string[];
  filter?: string;
  across?: string[];
  combine?: Combine;
  windowMinutes: number;
}): { pipeline: string; timeSeries: boolean } => {
  if (intent === 'ratio' && !denominator) {
    throw new ProposalQueryError('A ratio needs denominator_field.');
  }
  const measures: Array<{ name: string; measure: Measure }> =
    intent === 'ratio' && denominator
      ? [
          { name: 'numerator', measure: ratioPart(numerator, direction) },
          { name: 'denominator', measure: ratioPart(denominator, direction) },
        ]
      : [{ name: 'v', measure: measureFor(numerator, intent, direction) }];
  const timeSeries = measures.some(({ measure }) => measure.timeSeries);
  if (
    timeSeries &&
    measures.some(({ measure }) => measure.perWindow !== undefined && !measure.timeSeries)
  ) {
    throw new ProposalQueryError(
      'The ratio mixes a cumulative and a delta counter; code cannot read both in one query. Write it with kind esql and a justification.'
    );
  }
  const counterInvolved = [numerator, denominator].some(
    (facts) => facts?.field.metric_type === 'counter'
  );
  const additive = counterInvolved || intent === 'ratio';
  if (across.length > 0 && additive && combine && combine !== 'sum') {
    throw new ProposalQueryError(
      'Counter amounts and ratio parts only add up across series: use combine sum.'
    );
  }
  if (across.length > 0 && !additive && !combine) {
    throw new ProposalQueryError(
      `Say how the series of ${numerator.field.name} combine per entity: set combine to max, min, avg or sum.`
    );
  }
  const combineWith = combine ?? 'sum';
  const entity = entityFields.map(quote);
  const by = (fields: string[]) => (fields.length > 0 ? ` BY ${fields.join(', ')}` : '');
  const present = [numerator, denominator]
    .flatMap((facts) => (facts ? [`${quote(facts.field.name)} IS NOT NULL`] : []))
    .join(' OR ');
  const lines = [`WHERE (${present})${filter ? ` AND (${filter})` : ''}`];
  const stats = measures.map(({ name, measure }) => `${name} = ${measure.expr}`).join(', ');
  if (across.length > 0) {
    lines.push(`STATS ${stats}${by([...entity, ...across.map(quote)])}`);
    lines.push(
      `STATS ${measures
        .map(({ name }) => `${name} = ${combineWith.toUpperCase()}(${name})`)
        .join(', ')}${by(entity)}`
    );
  } else {
    lines.push(`STATS ${stats}${by(entity)}`);
  }
  const seconds = windowMinutes * 60;
  if (intent === 'ratio') {
    lines.push('EVAL value = CASE(denominator > 0, TO_DOUBLE(numerator) / denominator, NULL)');
  } else {
    lines.push(measures[0].measure.perWindow ? `EVAL value = v / ${seconds}` : 'EVAL value = v');
  }
  lines.push(`KEEP ${[...entity, 'value'].join(', ')}`);
  return { pipeline: lines.join('\n| '), timeSeries };
};

/** Dimensions that split one entity into more than one series of a metric over a window. */
export const findSplittingDimensions = async (
  context: CatalogueContext,
  {
    fields: metricFields,
    entityFields,
    filter,
    windowMinutes,
    budget,
  }: {
    fields: string[];
    entityFields: string[];
    filter?: string;
    windowMinutes: number;
    budget: MetricsOnboardingBudget;
  }
): Promise<{ entities: number; splitting: Array<{ dimension: string; max_values: number }> }> => {
  const { fields } = await getFieldInventory(context);
  const dimensions = fields
    .filter(
      ({ name, dimension }) => dimension && FIELD_NAME.test(name) && !entityFields.includes(name)
    )
    .map(({ name }) => name)
    .slice(0, MAX_SPLIT_DIMENSIONS);
  if (dimensions.length === 0) {
    return { entities: 0, splitting: [] };
  }
  const present = metricFields.map((field) => `${quote(field)} IS NOT NULL`).join(' OR ');
  const by = entityFields.length > 0 ? ` BY ${entityFields.map(quote).join(', ')}` : '';
  const pipeline = `WHERE @timestamp > NOW() - ${windowMinutes} minutes AND (${present})${
    filter ? ` AND (${filter})` : ''
  }
| EVAL ${dimensions
    .map((name, index) => `k${index} = MV_CONCAT(MV_SORT(TO_STRING(${quote(name)})), ",")`)
    .join(', ')}
| STATS ${dimensions.map((_, index) => `d${index} = COUNT_DISTINCT(k${index})`).join(', ')}${by}
| STATS entities = COUNT(*), ${dimensions.map((_, index) => `m${index} = MAX(d${index})`).join(', ')}
| LIMIT 1`;
  const { rows } = await runBudgetedQuery({
    esClient: context.esClient,
    query: buildSafeQuery(context.source.esql, pipeline),
    budget,
    signal: context.signal,
  });
  const [row] = rows;
  return {
    entities: Number(row?.entities ?? 0),
    splitting: dimensions
      .flatMap((dimension, index) => {
        const values = Number(row?.[`m${index}`] ?? 0);
        return values > 1 ? [{ dimension, max_values: values }] : [];
      })
      .sort((left, right) => right.max_values - left.max_values),
  };
};

const COUNTER_MAX_MIN = /MAX\s*\([^)]*\)\s*-\s*MIN\s*\(/i;

/** True when the pipeline takes MAX minus MIN, or MAX and MIN, of a counter field. */
export const usesMaxMinOnCounter = (
  pipeline: string,
  counters: readonly string[]
): string | undefined =>
  counters.find((name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reference = new RegExp(`\`?${escaped}\`?(?![\\w.])`);
    if (!reference.test(pipeline)) {
      return false;
    }
    const around = (fn: string) =>
      new RegExp(`${fn}\\s*\\(\\s*(TO_DOUBLE\\s*\\(\\s*)?\`?${escaped}\`?`, 'i').test(pipeline);
    return COUNTER_MAX_MIN.test(pipeline) || (around('MAX') && around('MIN'));
  });

const splitMessage = (field: string, splitting: Array<{ dimension: string; max_values: number }>) =>
  `Each entity must be one series, but ${field} has more than one per entity, split by ${splitting
    .slice(0, 6)
    .map(({ dimension, max_values: values }) => `${dimension} (up to ${values} values)`)
    .join(
      ', '
    )}. Add those fields to entity_fields, fix them with filter, or list them in across with combine to say how the series add up.`;

/**
 * Turns a proposal's query input into the check pipeline, or throws a ProposalQueryError the
 * agent can act on. Spec queries are written by code; known definitions are reused as they are;
 * ES|QL from the agent must be justified and pass the same semantic checks.
 */
export const resolveProposalQuery = async (
  context: CatalogueContext,
  {
    query,
    entity_fields: entityFields,
    window_minutes: windowMinutes,
    direction,
    entity_type: entityType,
  }: {
    query: ProposalQueryInput;
    entity_fields: string[];
    window_minutes: number;
    direction: 'higher_is_worse' | 'lower_is_worse';
    entity_type: string | null;
  }
): Promise<ResolvedProposalQuery> => {
  const budget = new MetricsOnboardingBudget({
    maxToolCalls: Number.MAX_SAFE_INTEGER,
    maxQueryMs: SPLIT_QUERY_BUDGET_MS,
    maxProposals: 0,
  });
  if (query.kind === 'known_definition') {
    const { definitions } = await describeKnownDefinitions(context);
    const matching = definitions.filter(
      ({ signal, entity_type: type }) =>
        signal === query.signal && (!entityType || type === entityType)
    );
    if (matching.length !== 1) {
      const variants = definitions
        .filter(({ signal }) => signal === query.signal)
        .map(({ entity_type: type }) => type);
      throw new ProposalQueryError(
        variants.length === 0
          ? `No known definition has signal ${query.signal}.`
          : `Known definition ${query.signal} exists for entity types ${variants.join(', ')}; set entity_type to one of them.`
      );
    }
    return { pipeline: matching[0].esql_pipeline, timeSeries: false, built_by: 'known_definition' };
  }

  const { fields } = await getFieldInventory(context);
  const byName = new Map(fields.map((field) => [field.name, field]));
  const lookup = (name: string | undefined, role: string): InventoryField => {
    const field = name ? byName.get(name) : undefined;
    if (!field) {
      throw new ProposalQueryError(
        name ? `${role} ${name} is not a live field of this source.` : `Set ${role}.`
      );
    }
    return field;
  };
  const numerator = lookup(query.field, 'field');
  const denominator = query.denominator_field
    ? lookup(query.denominator_field, 'denominator_field')
    : undefined;
  const metricFields = [numerator, denominator].flatMap((field) => (field ? [field.name] : []));
  const temporality = await getCounterTemporality(context, metricFields);
  const facts = (field: InventoryField): FieldFacts => ({
    field,
    temporality: temporality.get(field.name)?.temporality,
  });
  const describe = (field: InventoryField) => ({
    field: field.name,
    type: field.mapping_types.join('|'),
    kind: kindOf(facts(field)),
    ...(temporality.get(field.name)
      ? { temporality: temporality.get(field.name)?.temporality }
      : {}),
  });

  if (query.kind === 'spec') {
    entityFields.forEach((name) => lookup(name, 'entity field'));
    (query.across ?? []).forEach((name) => lookup(name, 'across field'));
  }
  const { splitting } = await findSplittingDimensions(context, {
    fields: metricFields,
    // A column an ES|QL query derives is not a field; only real fields can be grouped on here.
    entityFields: entityFields.filter((name) => byName.has(name)),
    filter: query.filter,
    windowMinutes,
    budget,
  });

  if (query.kind === 'esql') {
    const pipeline = query.esql_pipeline ?? '';
    if (!pipeline.trim()) {
      throw new ProposalQueryError('kind esql needs esql_pipeline.');
    }
    if ((query.justification ?? '').trim().length < 20) {
      throw new ProposalQueryError(
        'kind esql needs a justification: say why the spec (level, rate, ratio, state) cannot express this check.'
      );
    }
    const counters = fields
      .filter(({ metric_type: metricType }) => metricType === 'counter')
      .map(({ name }) => name);
    const maxMin = usesMaxMinOnCounter(pipeline, counters);
    if (maxMin) {
      throw new ProposalQueryError(
        `${maxMin} is a counter: MAX minus MIN gives a wrong amount across series, resets and delta documents. Use kind spec with aggregation_intent rate or level, which reads it per series.`
      );
    }
    const unhandled = splitting.filter(({ dimension }) => !pipeline.includes(dimension));
    if (unhandled.length > 0) {
      throw new ProposalQueryError(splitMessage(numerator.name, unhandled));
    }
    return {
      pipeline,
      timeSeries: false,
      built_by: 'agent',
      facts: metricFields.map((name) => describe(lookup(name, 'field'))),
    };
  }

  // A field already in entity_fields does not split the entity.
  const across = (query.across ?? []).filter((name) => !entityFields.includes(name));
  const unhandled = splitting.filter(({ dimension }) => !across.includes(dimension));
  if (unhandled.length > 0) {
    throw new ProposalQueryError(splitMessage(numerator.name, unhandled));
  }
  if (!query.aggregation_intent) {
    throw new ProposalQueryError('kind spec needs aggregation_intent.');
  }
  const { pipeline, timeSeries } = buildSpecPipeline({
    numerator: facts(numerator),
    denominator: denominator ? facts(denominator) : undefined,
    intent: query.aggregation_intent,
    direction,
    entityFields,
    filter: query.filter,
    across,
    combine: query.combine,
    windowMinutes,
  });
  return {
    pipeline,
    timeSeries,
    built_by: 'code',
    facts: metricFields.map((name) => describe(lookup(name, 'field'))),
  };
};
