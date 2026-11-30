/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { orderBy, uniq, uniqBy } from 'lodash';
import { esqlTimeRange } from './esql_time_range';

export interface CategorizeWithSampleRow {
  count: number;
  pattern: string;
  sample: string;
  /** Set only when categorizing with `groupBy`; `null` when no grouping field holds an accepted value. */
  group?: string | null;
}

/** A field `groupBy` reads the group from; `values` limits it to those, so a wide field cannot explode the groups. */
export interface CategorizeGroupField {
  field: string;
  values?: string[];
}

const GROUP_COLUMN = 'group_key';

// Token form feeds `MATCH(field, tokens, {operator: "AND"})` exclusion in the two-pass flow.
export type CategorizeOutputFormat = 'regex' | 'tokens';

// Caps both passes so neither falls back to a full-population scan on a busy stream.
export const CATEGORIZE_MAX_DOCS_TO_SAMPLE = 100_000;

// Stream fraction above which a pattern is "noise", excluded from the rare pass.
export const NOISE_FRACTION_DEFAULT = 0.01;

// ES|QL's implicit row cap; on truncation the ASC sort keeps the rare tail.
const MAX_CATEGORIZE_ROWS = 1000;

// Dotted paths become column-segment arrays, which `esql.col(...)` needs for nesting.
export function columnPath(field: string): string | string[] {
  return field.includes('.') ? field.split('.') : field;
}

/**
 * First field of `fields` holding a value it accepts, as a keyword: the key `groupBy` splits
 * patterns on. A multivalued field counts as its smallest value: `STATS ... BY` would otherwise
 * put the document in one group per value, and no comparison accepts a multivalue.
 */
export function buildCategorizeGroupExpression(fields: CategorizeGroupField[]): ESQLAstExpression {
  const [first, ...rest] = fields.map(({ field, values }) => {
    const value = esql.exp`MV_MIN(${esql.col(columnPath(field))}::keyword)`;
    return values
      ? esql.exp`CASE(${value} IN (${values.map((accepted) => esql.str(accepted))}), ${value})`
      : value;
  });
  return rest.length === 0 ? first : esql.exp`COALESCE(${[first, ...rest]})`;
}

/**
 * Per-pattern doc count + one representative sample. `::keyword` cast because `TOP`
 * needs an aggregatable field. Metadata-free (no `_index`/`_id`/`_source`) so it
 * also runs on ES|QL views, where `METADATA _index` raises `Unknown column`.
 */
export function buildCategorizeWithSampleQuery({
  indices,
  field,
  limit = MAX_CATEGORIZE_ROWS,
  samplingProbability,
  outputFormat,
  excludeTokens,
  countThreshold,
  order = 'ASC',
  start,
  end,
  kql,
  groupBy = [],
}: {
  indices: string | string[];
  field: string;
  start?: number;
  end?: number;
  kql?: string;
  limit?: number;
  samplingProbability: number;
  outputFormat?: CategorizeOutputFormat;
  excludeTokens?: string[];
  countThreshold?: number;
  order?: 'ASC' | 'DESC';
  /** Counts each pattern once per group. */
  groupBy?: CategorizeGroupField[];
}): string {
  const fieldCol = esql.col(columnPath(field));

  let query = esql.from(Array.isArray(indices) ? indices : [indices]);

  if (start !== undefined && end !== undefined) {
    query = query.where`${esqlTimeRange(start, end)}`;
  }
  if (kql) {
    query = query.where`KQL(${esql.str(kql)})`;
  }

  // Documents without the field would all land in one empty pattern.
  // Exclusion predicates must sit before SAMPLE and STATS, on the indexed field.
  const whereClauses = [esql.exp`${fieldCol} IS NOT NULL`];
  for (const tokens of excludeTokens ?? []) {
    if (tokens.length > 0) {
      whereClauses.push(esql.exp`NOT MATCH(${fieldCol}, ${esql.str(tokens)}, {"operator": "AND"})`);
    }
  }
  query = query.where`${whereClauses.reduce((acc, current) => esql.exp`${acc} AND ${current}`)}`;

  if (samplingProbability < 1) {
    query = query.pipe`SAMPLE ${esql.num(samplingProbability)}`;
  }

  const categorize =
    outputFormat === 'tokens'
      ? esql.exp`CATEGORIZE(${fieldCol}, {"output_format": "tokens"})`
      : esql.exp`CATEGORIZE(${fieldCol})`;
  let stats =
    groupBy.length > 0
      ? query.pipe`STATS count = COUNT(*), sample = TOP(${fieldCol}::keyword, 1, "desc") BY pattern = ${categorize}, ${esql.col(
          GROUP_COLUMN
        )} = ${buildCategorizeGroupExpression(groupBy)}`
      : query.pipe`STATS count = COUNT(*), sample = TOP(${fieldCol}::keyword, 1, "desc") BY pattern = ${categorize}`;

  if (countThreshold !== undefined) {
    stats = stats.where`count > ${esql.num(countThreshold)}`;
  }

  return stats
    .sort([['count'], order, ''])
    .limit(limit)
    .print('basic');
}

export function parseCategorizeWithSampleRows(
  response: ESQLSearchResponse
): CategorizeWithSampleRow[] {
  const countIndex = response.columns.findIndex((column) => column.name === 'count');
  const sampleIndex = response.columns.findIndex((column) => column.name === 'sample');
  const patternIndex = response.columns.findIndex((column) => column.name === 'pattern');
  const groupIndex = response.columns.findIndex((column) => column.name === GROUP_COLUMN);

  if (countIndex === -1 || sampleIndex === -1 || patternIndex === -1) {
    return [];
  }

  return response.values.flatMap((row) => {
    const count = row[countIndex];
    const pattern = row[patternIndex];
    const rawSample = row[sampleIndex];
    const sample = Array.isArray(rawSample) ? rawSample[0] : rawSample;

    if (typeof count !== 'number' || typeof pattern !== 'string') {
      return [];
    }

    const group = groupIndex === -1 ? undefined : row[groupIndex];

    return [
      {
        count,
        pattern,
        sample: typeof sample === 'string' ? sample : '',
        ...(groupIndex === -1 ? {} : { group: typeof group === 'string' ? group : null }),
      },
    ];
  });
}

/**
 * Two-pass categorization that surfaces rare patterns single-pass sampling drops.
 * Pass 1 (sampled) keeps only patterns above the noise threshold — the head a
 * random sample always sees. Pass 2 `NOT MATCH`-excludes the head and
 * recategorizes the small residual at near-full probability, so rare patterns are
 * counted exactly. Counts are normalized back to population estimates.
 *
 * With `groupBy`, rows are per (pattern, group). The noise threshold still applies
 * to a pattern's total, so pass 1 runs unthresholded and the head is cut here.
 */
export async function categorizeWithNoiseExclusion({
  esClient,
  indices,
  field,
  total,
  samplingProbability,
  start,
  end,
  kql,
  groupBy = [],
  noiseFraction = NOISE_FRACTION_DEFAULT,
  maxDocsToSample = CATEGORIZE_MAX_DOCS_TO_SAMPLE,
}: {
  esClient: TracedElasticsearchClient;
  indices: string | string[];
  field: string;
  /** Documents holding a value for `field` within the range and KQL below. */
  total: number;
  samplingProbability: number;
  start?: number;
  end?: number;
  kql?: string;
  groupBy?: CategorizeGroupField[];
  noiseFraction?: number;
  maxDocsToSample?: number;
}): Promise<CategorizeWithSampleRow[]> {
  const p1 = samplingProbability;
  const run = (operationName: string, query: string) =>
    esClient.esql(operationName, { query }) as unknown as Promise<ESQLSearchResponse>;
  const scope = { indices, field, start, end, kql, groupBy };
  const isGrouped = groupBy.length > 0;

  // In sampled space a `noiseFraction` pattern appears at `noiseFraction*total*p1` docs.
  const sampledThreshold = noiseFraction * total * p1;

  const headQuery = buildCategorizeWithSampleQuery({
    ...scope,
    samplingProbability: p1,
    outputFormat: 'tokens',
    ...(isGrouped ? { order: 'DESC' } : { countThreshold: sampledThreshold }),
  });
  const sampledRows = parseCategorizeWithSampleRows(
    await run('categorize_noise_exclusion_head', headQuery)
  );
  const headRows = normalizeCounts(
    isGrouped ? keepPatternsAbove(sampledRows, sampledThreshold) : sampledRows,
    p1
  );

  if (headRows.length === 0) {
    if (isGrouped) {
      // Pass 1 already is the plain sampled categorize.
      return dedupeByPattern(normalizeCounts(sampledRows, p1));
    }
    // No head to strip; a plain sampled categorize is the cheapest safe option.
    // DESC: unthresholded, so ASC silently truncates to the rarest 1000 on wide streams.
    const plainQuery = buildCategorizeWithSampleQuery({
      ...scope,
      samplingProbability: p1,
      outputFormat: 'tokens',
      order: 'DESC',
    });
    return dedupeByPattern(
      normalizeCounts(
        parseCategorizeWithSampleRows(await run('categorize_noise_exclusion_plain', plainQuery)),
        p1
      )
    );
  }

  const excludeTokens = uniq(headRows.map((row) => row.pattern)).filter(
    (pattern) => pattern.length > 0
  );
  const headDocs = headRows.reduce((sum, row) => sum + row.count, 0);
  // Zero is no reason to skip pass 2: a multivalued field counts a document once per value.
  const residual = Math.max(0, total - headDocs);
  const p2 = residual > maxDocsToSample ? maxDocsToSample / residual : 1;

  const rareQuery = buildCategorizeWithSampleQuery({
    ...scope,
    samplingProbability: p2,
    outputFormat: 'tokens',
    excludeTokens,
  });
  const rareRows = normalizeCounts(
    parseCategorizeWithSampleRows(await run('categorize_noise_exclusion_rare', rareQuery)),
    p2
  );

  return dedupeByPattern([...headRows, ...rareRows]);
}

function normalizeCounts(
  rows: CategorizeWithSampleRow[],
  samplingProbability: number
): CategorizeWithSampleRow[] {
  if (samplingProbability >= 1) {
    return rows;
  }
  return rows.map((row) => ({ ...row, count: Math.round(row.count / samplingProbability) }));
}

function keepPatternsAbove(
  rows: CategorizeWithSampleRow[],
  threshold: number
): CategorizeWithSampleRow[] {
  const totals = new Map<string, number>();
  for (const { pattern, count } of rows) {
    totals.set(pattern, (totals.get(pattern) ?? 0) + count);
  }
  return rows.filter(({ pattern }) => (totals.get(pattern) ?? 0) > threshold);
}

function dedupeByPattern(rows: CategorizeWithSampleRow[]): CategorizeWithSampleRow[] {
  // Sort desc first so the higher-count representative wins when an approximate
  // `NOT MATCH` lets a head remnant through pass 2.
  return uniqBy(
    orderBy(rows, (row) => row.count, 'desc'),
    (row) => (row.group === undefined ? row.pattern : JSON.stringify([row.pattern, row.group]))
  );
}
