/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { orderBy, uniqBy } from 'lodash';
import { esqlTimeRange } from './esql_time_range';

export interface CategorizeWithSampleRow {
  count: number;
  pattern: string;
  sample: string;
  timestamp?: string;
}

export type TimestampedSampleRow = CategorizeWithSampleRow & {
  timestamp: string;
  truncated: boolean;
};

// Callers inline the sample in a query, and ES|QL rejects statements above 1,000,000 characters.
const MAX_SAMPLE_LENGTH = 1000;

const hasUsableSample = ({ pattern, sample }: CategorizeWithSampleRow): boolean =>
  /[\p{L}\p{N}]/u.test(pattern) && /[\p{L}\p{N}]/u.test(sample);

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

interface CategorizeInput {
  indices: string | string[];
  field: string;
  start?: number;
  end?: number;
  kql?: string;
  samplingProbability: number;
  excludeTokens?: string[];
}

function buildCategorizeInput({
  indices,
  field,
  start,
  end,
  kql,
  samplingProbability,
  excludeTokens,
}: CategorizeInput) {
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

  return { query, fieldCol };
}

/** Counts documents per pattern and selects a representative without requiring source metadata. */
export function buildCategorizeWithSampleQuery({
  limit = MAX_CATEGORIZE_ROWS,
  outputFormat,
  countThreshold,
  order = 'ASC',
  ...input
}: CategorizeInput & {
  limit?: number;
  outputFormat?: CategorizeOutputFormat;
  countThreshold?: number;
  order?: 'ASC' | 'DESC';
}): string {
  const { query, fieldCol } = buildCategorizeInput(input);
  const category =
    outputFormat === 'tokens'
      ? esql.exp`CATEGORIZE(${fieldCol}, {"output_format": "tokens"})`
      : esql.exp`CATEGORIZE(${fieldCol})`;
  let stats = query.pipe`STATS count = COUNT(*), sample = TOP(${fieldCol}::keyword, 1, "desc") BY pattern = ${category}`;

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
  const timeIndex = response.columns.findIndex((column) => column.name === 'sample_time');

  if (countIndex === -1 || sampleIndex === -1 || patternIndex === -1) {
    return [];
  }

  return response.values.flatMap((row) => {
    const count = row[countIndex];
    const pattern = row[patternIndex];
    const rawSample = row[sampleIndex];
    const sample = Array.isArray(rawSample) && timeIndex === -1 ? rawSample[0] : rawSample;

    if (typeof count !== 'number' || typeof pattern !== 'string') {
      return [];
    }

    const timestamp = row[timeIndex];
    return [
      {
        count,
        pattern,
        sample: typeof sample === 'string' ? sample : '',
        ...(typeof timestamp === 'string' ? { timestamp } : {}),
      },
    ];
  });
}

/** Finds frequent patterns with a real timestamp/message pair for each representative. */
export async function categorizeTopPatterns({
  esClient,
  total,
  size,
  fieldType,
  ...scope
}: {
  esClient: TracedElasticsearchClient;
  indices: string[];
  field: string;
  /** ES|QL column type of `field`; only `text` gets the exact residual pass. */
  fieldType?: string;
  start: number;
  end: number;
  kql: string;
  total: number;
  size: number;
}): Promise<TimestampedSampleRow[]> {
  if (total === 0) return [];

  const run = async (samplingProbability: number, excludeTokens?: string[]) => {
    const { query: source, fieldCol } = buildCategorizeInput({
      ...scope,
      samplingProbability,
      excludeTokens,
    });
    // A document can contribute to several head patterns, so their sum can't bound the residual.
    const input = excludeTokens?.length ? source.limit(CATEGORIZE_MAX_DOCS_TO_SAMPLE) : source;
    const boundedValue = esql.exp`LEFT(${fieldCol}::keyword, ${esql.num(MAX_SAMPLE_LENGTH)})`;
    // Without expansion LAST returns the whole array for every category it contributed to.
    const query = input.pipe`MV_EXPAND ${fieldCol}`
      .pipe`STATS count = COUNT(*), sample = LAST(${boundedValue}, @timestamp), sample_time = MAX(@timestamp) BY pattern = CATEGORIZE(${fieldCol}, {"output_format": "tokens"})`
      .sort([['count'], 'DESC', ''], [['pattern'], 'ASC', ''])
      .limit(size * 10)
      .print('basic');
    const response = (await esClient.esql('categorize_top_patterns', {
      query,
    })) as unknown as ESQLSearchResponse;
    return parseCategorizeWithSampleRows(response).flatMap((row): TimestampedSampleRow[] => {
      const { timestamp, sample } = row;
      if (!timestamp || !hasUsableSample(row)) return [];
      // LEFT counts code points, not UTF-16 units.
      return [{ ...row, timestamp, truncated: Array.from(sample).length >= MAX_SAMPLE_LENGTH }];
    });
  };

  const probability = Math.min(1, CATEGORIZE_MAX_DOCS_TO_SAMPLE / total);
  const rows = await run(probability);
  if (probability === 1) return rows;

  const estimated = normalizeCounts(rows, probability);
  const head = estimated.filter(({ count }) => count > total * NOISE_FRACTION_DEFAULT);
  const estimatedResidual = total - head.reduce((sum, row) => sum + row.count, 0);
  // MATCH compares a keyword's whole value, so token exclusion would remove nothing.
  // With every slot filled by a sampled pattern, the exact pass would only reorder the tail.
  if (
    fieldType !== 'text' ||
    !head.length ||
    estimated.length >= size ||
    estimatedResidual > CATEGORIZE_MAX_DOCS_TO_SAMPLE
  ) {
    return estimated;
  }
  const remaining = await run(
    1,
    head.map(({ pattern }) => pattern)
  );
  // Token exclusion is approximate: retain first-pass candidates that it also removed.
  return dedupeByPattern([...head, ...remaining, ...estimated]);
}

/**
 * Two-pass categorization that surfaces rare patterns single-pass sampling drops.
 * Pass 1 (sampled) keeps only patterns above the noise threshold — the head a
 * random sample always sees. Pass 2 `NOT MATCH`-excludes the head and
 * recategorizes the small residual at near-full probability, so rare patterns are
 * counted exactly. Counts are normalized back to population estimates.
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
  noiseFraction?: number;
  maxDocsToSample?: number;
}): Promise<CategorizeWithSampleRow[]> {
  const p1 = samplingProbability;
  const run = (operationName: string, query: string) =>
    esClient.esql(operationName, { query }) as unknown as Promise<ESQLSearchResponse>;
  const scope = { indices, field, start, end, kql };

  // In sampled space a `noiseFraction` pattern appears at `noiseFraction*total*p1` docs.
  const sampledThreshold = noiseFraction * total * p1;

  const headQuery = buildCategorizeWithSampleQuery({
    ...scope,
    samplingProbability: p1,
    outputFormat: 'tokens',
    countThreshold: sampledThreshold,
  });
  const headRows = normalizeCounts(
    parseCategorizeWithSampleRows(await run('categorize_noise_exclusion_head', headQuery)),
    p1
  );

  if (headRows.length === 0) {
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

  const excludeTokens = headRows.map((row) => row.pattern).filter((pattern) => pattern.length > 0);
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

function normalizeCounts<Row extends CategorizeWithSampleRow>(
  rows: Row[],
  samplingProbability: number
): Row[] {
  if (samplingProbability >= 1) {
    return rows;
  }
  return rows.map((row) => ({ ...row, count: Math.round(row.count / samplingProbability) }));
}

function dedupeByPattern<Row extends CategorizeWithSampleRow>(rows: Row[]): Row[] {
  // Sort desc first so the higher-count representative wins when an approximate
  // `NOT MATCH` lets a remnant through pass 2.
  return uniqBy(
    orderBy(rows, (row) => row.count, 'desc'),
    (row) => row.pattern
  );
}
