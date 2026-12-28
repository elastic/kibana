/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql as composeEsql } from '@elastic/esql';
import type { ComposerQuery } from '@elastic/esql';
import { GROUNDING_BOUNDS } from '../grounding_limits';
import type { LogExample, ResolvedScope } from '../types';

export type SampleOrder = 'newest' | 'oldest';

interface PatternsParams {
  /** The text column to group; with none, the aggregates cover the whole scope in one row. */
  field?: string;
  /** Whether the lines keep `@timestamp` after the indicator's projection. */
  hasTimestamp: boolean;
  contextFields?: readonly string[];
  /** With no `field`: the column whose absence to count, as `without_field`. */
  countWithout?: string;
}

/**
 * A column as a template hole, escaped by the composer: `a-b` and `labels.app/name` are one column
 * each, not a subtraction or a division. The dots are the column's path, as the response names it.
 */
export const toColumn = (name: string) => composeEsql.col(name.split('.'));

// SAMPLE must select one value: separate aggregates can mix rows. Only encode the prefixes
// so the message can contain arbitrary delimiters without any escaping.
const exampleColumn = (field: string, contextFields: readonly string[]) =>
  contextFields.reduceRight(
    (value, name) =>
      composeEsql.exp`CONCAT(COALESCE(TO_BASE64(TO_STRING(${toColumn(name)})), ""), ":", ${value})`,
    composeEsql.exp`${toColumn(field)}`
  );

/** Unpack one sampled value without shortening identifiers or treating missing fields as matches. */
export const readExample = (
  value: string,
  contextFields: readonly string[]
): Omit<LogExample, 'ref'> => {
  const context: Record<string, string> = {};
  let example = value;
  for (const name of contextFields) {
    const end = example.indexOf(':');
    if (end < 0) return { example: value };
    const id = Buffer.from(example.slice(0, end), 'base64').toString();
    if (id && id.length <= GROUNDING_BOUNDS.max_name_length) context[name] = id;
    example = example.slice(end + 1);
  }
  return Object.keys(context).length ? { example, context } : { example };
};

/** A read composed on a scope; only its text is used. */
export interface ScopeQuery {
  print: (mode: 'basic') => string;
}

const POPULATION_PLACEHOLDER = 'FROM population';

/**
 * A new query of the scope's settings, over a stand-in for its population. A composer query is
 * mutable and has no clone, so every read starts its own.
 */
const startFromScope = ({ settings }: ResolvedScope): ComposerQuery => {
  const query = composeEsql(POPULATION_PLACEHOLDER);
  Object.entries(settings).forEach(([name, value]) => query.addSetCommand(name, value));
  return query;
};

// The population goes in as text once the rest is printed: the composer would reprint its filters.
const overPopulation = (query: ComposerQuery, { population }: ResolvedScope): ScopeQuery => ({
  print: (mode) => query.print(mode).replace(POPULATION_PLACEHOLDER, () => population),
});

/** The `KEEP`/`DROP` the scope carries, so a field they hid is in no read. A series scope has none. */
const applyProjection = (query: ComposerQuery, { projection }: ResolvedScope): ComposerQuery =>
  projection.reduce((piped, command) => piped.pipe(command), query);

/**
 * The newest lines of the scope, with the indicator's projection: what a summary reads the column
 * names and the text field from. Run with the null columns dropped, so the columns are the ones
 * that hold a value in any of them.
 */
export const composeNewestRows = (scope: ResolvedScope): ScopeQuery => {
  const newest = startFromScope(scope).pipe`SORT @timestamp DESC`
    .pipe`LIMIT ${GROUNDING_BOUNDS.column_discovery_rows}`;
  return overPopulation(applyProjection(newest, scope), scope);
};

/**
 * No line at all, only the columns the scope maps after the indicator's projection: what tells a
 * name that is not a column from one that no recent line has a value for.
 */
export const composeColumns = (scope: ResolvedScope): ScopeQuery =>
  overPopulation(applyProjection(startFromScope(scope), scope).pipe`LIMIT 0`, scope);

/**
 * The scope's lines grouped by message pattern of `field`, most frequent first, with each
 * pattern's count, first and last seen and one example. With no `field`, the same aggregates over
 * the whole scope, for a scope that has no text column. The projection runs before the grouping,
 * so a field the indicator hid cannot be grouped.
 */
export const composePatterns = (
  scope: ResolvedScope,
  { field, hasTimestamp, contextFields = [], countWithout }: PatternsParams
): ScopeQuery => {
  const projected = applyProjection(startFromScope(scope), scope);
  if (field === undefined) {
    if (countWithout !== undefined) {
      const missing = toColumn(countWithout);
      return overPopulation(
        hasTimestamp
          ? projected.pipe`STATS count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), without_field = COUNT(*) WHERE ${missing} IS NULL`
          : projected.pipe`STATS count = COUNT(*), without_field = COUNT(*) WHERE ${missing} IS NULL`,
        scope
      );
    }
    return overPopulation(
      hasTimestamp
        ? projected.pipe`STATS count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp)`
        : projected.pipe`STATS count = COUNT(*)`,
      scope
    );
  }
  const column = toColumn(field);
  const example = exampleColumn(field, contextFields);
  const grouped = hasTimestamp
    ? projected.pipe`STATS count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), example = SAMPLE(${example}, 1) BY pattern = CATEGORIZE(${column})`
    : projected.pipe`STATS count = COUNT(*), example = SAMPLE(${example}, 1) BY pattern = CATEGORIZE(${column})`;
  return overPopulation(
    grouped.pipe`SORT count DESC`.pipe`LIMIT ${GROUNDING_BOUNDS.patterns_query_limit}`,
    scope
  );
};

/** The fallback when grouping fails: three examples of `field` over the whole scope. */
export const composeExamples = (
  scope: ResolvedScope,
  { field, hasTimestamp, contextFields = [] }: PatternsParams & { field: string }
): ScopeQuery => {
  const projected = applyProjection(startFromScope(scope), scope);
  const column = exampleColumn(field, contextFields);
  return overPopulation(
    hasTimestamp
      ? projected.pipe`STATS count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), examples = SAMPLE(${column}, 3)`
      : projected.pipe`STATS count = COUNT(*), examples = SAMPLE(${column}, 3)`,
    scope
  );
};

/**
 * Time-ordered rows, optionally narrowed to named fields after the indicator's projection.
 * `withTimestamp` is false for a scope whose projection hides `@timestamp`.
 */
export const composeSample = (
  scope: ResolvedScope,
  {
    fields,
    order,
    withTimestamp = true,
  }: { fields?: string[]; order: SampleOrder; withTimestamp?: boolean }
): ScopeQuery => {
  const start = startFromScope(scope);
  const sorted =
    order === 'newest' ? start.pipe`SORT @timestamp DESC` : start.pipe`SORT @timestamp ASC`;
  const limited = sorted.pipe`LIMIT ${GROUNDING_BOUNDS.sample_query_limit}`;
  const projected = applyProjection(limited, scope);
  if (!fields) return overPopulation(projected, scope);
  const columns = [...(withTimestamp ? ['@timestamp'] : []), ...fields].map((name) =>
    name.split('.')
  );
  const [first, ...rest] = columns;
  return overPopulation(projected.keep(first, ...rest), scope);
};
