/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import { esql } from '@elastic/esql';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { Logger } from '@kbn/logging';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import {
  buildCategorizeGroupExpression,
  buildCountQuery,
  esqlTimeRange,
  getEsqlColumnSchema,
  parseEsqlSourceDocuments,
  getEsqlDocumentId,
  categorizeWithNoiseExclusion,
  columnPath,
  type CategorizeGroupField,
  type CategorizeWithSampleRow,
} from '@kbn/ai-tools';
import { countBy, get, uniq, uniqBy } from 'lodash';
import objectHash from 'object-hash';

const MESSAGE_FIELD_CANDIDATES = ['message', 'body.text'];
const MAX_DOCS_TO_SAMPLE = 100_000;
// A representative value is not a unique key, so over-fetch per value and keep the first.
const SOURCE_FETCH_PER_VALUE = 10;
const ENTITY_FIELD_TYPES = new Set(['keyword', 'text']);
const ENTITY_COLUMN = '__entity';

export const getPatternId = ({ group, pattern }: CategorizeWithSampleRow): string =>
  objectHash([group, pattern]);

interface Representative {
  sample: string;
  group?: string | null;
}

const representativeKey = ({ sample, group }: Representative): string =>
  group === undefined ? sample : JSON.stringify([group, sample]);

interface GetDiverseSampleDocumentsOptions {
  esClient: TracedElasticsearchClient;
  index: string | string[];
  start: number;
  end: number;
  iteration: number;
  size?: number;
  backfillSize?: number;
  seenPatternIds?: ReadonlySet<string>;
  entityFields?: CategorizeGroupField[];
  logger: Logger;
  signal?: AbortSignal;
}

export async function getDiverseSampleDocuments({
  esClient,
  index,
  start,
  end,
  size = 100,
  backfillSize = 0,
  seenPatternIds,
  entityFields = [],
  iteration,
  logger,
  signal,
}: GetDiverseSampleDocumentsOptions): Promise<{
  hits: Array<SearchHit<Record<string, unknown>> & { patternId?: string }>;
}> {
  const indices = Array.isArray(index) ? index : [index];

  // Nothing to categorize in the early returns; the caller's random sampling arm backfills them.
  const { messageField, entityFields: mappedEntityFields } = await detectFields({
    esClient,
    index,
    start,
    end,
    entityFields,
    signal,
  });
  if (!messageField) {
    return { hits: [] };
  }

  const totalDocs = await runEsqlCount({ esClient, indices, start, end, field: messageField });
  if (totalDocs === 0) {
    return { hits: [] };
  }

  const samplingProbability =
    MAX_DOCS_TO_SAMPLE / totalDocs < 0.5 ? MAX_DOCS_TO_SAMPLE / totalDocs : 1;

  const groupedRows = await categorizeWithNoiseExclusion({
    esClient,
    indices,
    field: messageField,
    total: totalDocs,
    samplingProbability,
    start,
    end,
    groupBy: mappedEntityFields,
  });

  const isBalanced = new Set(groupedRows.map((row) => row.group)).size > 1;
  const window = isBalanced
    ? selectEntityBalancedWindow(groupedRows, { iteration, size, backfillSize, seenPatternIds })
    : selectStratifiedWindow(groupedRows, { iteration, size: size + backfillSize }).map((row) => ({
        ...row,
        group: undefined,
      }));

  // Skip symbol-only values: MATCH_PHRASE analyzes the string and matches nothing when it tokenizes to zero terms.
  const representatives = uniqBy(
    window.filter(({ sample }) => /[\p{L}\p{N}]/u.test(sample)),
    (row) => representativeKey(row)
  );

  if (representatives.length === 0) {
    return { hits: [] };
  }

  const keyToHit = await fetchRepresentativeDocuments({
    esClient,
    indices,
    field: messageField,
    entityFields: isBalanced ? mappedEntityFields : [],
    representatives,
    start,
    end,
  });

  const hits = representatives.flatMap((representative) => {
    const hit = keyToHit.get(representativeKey(representative));
    if (!hit) {
      return [];
    }
    return isBalanced && seenPatternIds
      ? [{ ...hit, patternId: getPatternId(representative) }]
      : [hit];
  });

  if (isBalanced) {
    logger.debug(
      () =>
        `Diverse sampling: balanced across entities by [${mappedEntityFields
          .map(({ field }) => field)
          .join(', ')}]: ${JSON.stringify(countBy(window, ({ group }) => group ?? '<none>'))}`
    );
  }

  if (hits.length < window.length) {
    logger.debug(
      `Diverse sampling: resolved ${hits.length}/${window.length} representative documents.`
    );
  }

  return { hits };
}

// Stable ordering by pattern identity, so sampling jitter on near-equal counts
// can't change which representative an iteration picks.
const hashPattern = (value: string): number => {
  const hashMultiplier = 31;
  const hashModulus = 2 ** 31 - 1;

  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * hashMultiplier + value.charCodeAt(i)) % hashModulus;
  }
  return hash;
};

/**
 * Cursor-free window of patterns for one iteration: rank by frequency, cut into
 * `size` bands, take one pattern per band so the window spans common→rare.
 * `iteration` rotates the within-band pick, advancing coverage without a
 * positional cursor; within-band order is {@link hashPattern} for jitter stability.
 */
export const selectStratifiedWindow = (
  rows: CategorizeWithSampleRow[],
  { iteration, size }: { iteration: number; size: number }
): CategorizeWithSampleRow[] => {
  if (rows.length <= size) {
    return rows;
  }

  const ranked = rows.slice().sort((a, b) => b.count - a.count);
  const rotation = Math.max(0, iteration - 1);
  const window: CategorizeWithSampleRow[] = [];

  for (let band = 0; band < size; band++) {
    const from = Math.floor((band * ranked.length) / size);
    const to = Math.floor(((band + 1) * ranked.length) / size);
    const members = ranked
      .slice(from, to)
      .sort((a, b) => hashPattern(a.pattern) - hashPattern(b.pattern));
    if (members.length > 0) {
      window.push(members[rotation % members.length]);
    }
  }

  return window;
};

export const selectEntityBalancedWindow = (
  rows: CategorizeWithSampleRow[],
  {
    iteration,
    size,
    backfillSize = 0,
    seenPatternIds,
  }: {
    iteration: number;
    size: number;
    backfillSize?: number;
    seenPatternIds?: ReadonlySet<string>;
  }
): CategorizeWithSampleRow[] => {
  const byHash = (a: string, b: string) => hashPattern(a) - hashPattern(b) || a.localeCompare(b);

  const patternsByEntity = new Map<string | null, CategorizeWithSampleRow[]>();
  for (const row of rows) {
    const entity = row.group ?? null;
    const patterns = patternsByEntity.get(entity);
    if (patterns) {
      patterns.push(row);
    } else {
      patternsByEntity.set(entity, [row]);
    }
  }
  // Documents naming no entity go last in a round.
  const entities = [...patternsByEntity.entries()]
    .sort(([a], [b]) => Number(a === null) - Number(b === null) || byHash(a ?? '', b ?? ''))
    // Random sampling already favors frequent patterns.
    .map(([, patterns]) =>
      patterns.sort((a, b) => a.count - b.count || byHash(a.pattern, b.pattern))
    );

  const deal = dealRoundRobin(entities);
  const limit = size + backfillSize;
  if (!seenPatternIds) {
    const offset = Math.max(0, iteration - 1) * limit;
    return deal.slice(offset, offset + limit);
  }
  // Filtering before the deal would restart an unfinished round.
  const window: CategorizeWithSampleRow[] = [];
  for (const row of deal) {
    if (window.length >= limit) {
      break;
    }
    if (!seenPatternIds.has(getPatternId(row))) {
      window.push(row);
    }
  }
  return window;
};

const dealRoundRobin = <T>(hands: T[][]): T[] => {
  const deal: T[] = [];
  const rounds = Math.max(0, ...hands.map((hand) => hand.length));
  for (let round = 0; round < rounds; round++) {
    for (const hand of hands) {
      if (round < hand.length) {
        deal.push(hand[round]);
      }
    }
  }
  return deal;
};

/**
 * Maps each representative value to its full document. Join key is the field value,
 * not `_id`, so views that drop `_source` work via `parseEsqlSourceDocuments`. A
 * value isn't unique, so one round's `LIMIT` can starve some; re-query the still
 * missing ones each round until none resolve (`pending` shrinks, so it terminates).
 */
async function fetchRepresentativeDocuments({
  esClient,
  indices,
  field,
  entityFields,
  representatives,
  start,
  end,
}: {
  esClient: TracedElasticsearchClient;
  indices: string[];
  field: string;
  entityFields: CategorizeGroupField[];
  representatives: Representative[];
  start: number;
  end: number;
}): Promise<Map<string, SearchHit<Record<string, unknown>>>> {
  const keyToHit = new Map<string, SearchHit<Record<string, unknown>>>();
  let pending = representatives;

  while (pending.length > 0) {
    const fetchResponse = (await esClient.esql('diverse_sample_fetch_sources', {
      query: buildSourceFetchQuery({
        indices,
        field,
        entityFields,
        representatives: pending,
        limit: pending.length * SOURCE_FETCH_PER_VALUE,
        start,
        end,
      }),
    })) as unknown as ESQLSearchResponse;

    const docs = parseEsqlSourceDocuments(fetchResponse);
    const joinValues = resolveFieldValues({ response: fetchResponse, docs, field });
    const entityValues = entityFields.map(({ field: entityField, values: accepted }) =>
      resolveFieldValues({
        response: fetchResponse,
        docs,
        field: entityField,
        multivalue: 'min',
      }).map((value) =>
        value !== undefined && (!accepted || accepted.includes(value)) ? value : undefined
      )
    );

    const resolvedBeforeRound = keyToHit.size;
    docs.forEach((doc, i) => {
      const sample = joinValues[i];
      if (sample === undefined) {
        return;
      }
      const key = representativeKey(
        entityFields.length === 0
          ? { sample }
          : { sample, group: entityValues.map((values) => values[i]).find(Boolean) ?? null }
      );
      if (!keyToHit.has(key)) {
        keyToHit.set(key, { _index: '', _id: getEsqlDocumentId(doc), _source: doc.source });
      }
    });

    if (keyToHit.size === resolvedBeforeRound) {
      break;
    }
    pending = pending.filter((representative) => !keyToHit.has(representativeKey(representative)));
  }

  return keyToHit;
}

function resolveFieldValues({
  response,
  docs,
  field,
  multivalue = 'first',
}: {
  response: ESQLSearchResponse;
  docs: Array<{ source: Record<string, unknown> }>;
  field: string;
  multivalue?: 'first' | 'min';
}): Array<string | undefined> {
  const normalize = (raw: unknown): string | undefined => {
    if (raw == null) {
      return undefined;
    }
    if (!Array.isArray(raw)) {
      return String(raw);
    }
    return multivalue === 'min' ? raw.map(String).sort()[0] : String(raw[0]);
  };

  // The column read is only safe when rows map 1:1 to the parsed documents.
  const fieldIndex =
    response.values.length === docs.length
      ? response.columns.findIndex((column) => column.name === field)
      : -1;

  return docs.map((doc, i) => {
    const fromColumn = fieldIndex === -1 ? undefined : normalize(response.values[i][fieldIndex]);
    const fromSource = normalize(field in doc.source ? doc.source[field] : get(doc.source, field));
    return fromColumn ?? fromSource;
  });
}

function buildSourceFetchQuery({
  indices,
  field,
  entityFields,
  representatives,
  limit,
  start,
  end,
}: {
  indices: string[];
  field: string;
  entityFields: CategorizeGroupField[];
  representatives: Representative[];
  limit: number;
  start: number;
  end: number;
}): string {
  const fieldCol = esql.col(columnPath(field));
  const values = uniq(representatives.map(({ sample }) => sample));
  const phrases = values
    .map((value) => esql.exp`MATCH_PHRASE(${fieldCol}, ${esql.str(value)})`)
    .reduce((acc, clause) => esql.exp`${acc} OR ${clause}`);

  const source = esql.from(indices, ['_id', '_source']).where`${esqlTimeRange(start, end)}`;

  if (entityFields.length === 0) {
    return source.where`(${phrases}) AND ${fieldCol}::keyword IN (${values.map((value) =>
      esql.str(value)
    )})`
      .limit(limit)
      .print('basic');
  }

  const entity = esql.col(ENTITY_COLUMN);
  const pairs = representatives
    .map(({ sample, group }) =>
      typeof group === 'string'
        ? esql.exp`${fieldCol}::keyword == ${esql.str(sample)} AND ${entity} == ${esql.str(group)}`
        : esql.exp`${fieldCol}::keyword == ${esql.str(sample)} AND ${entity} IS NULL`
    )
    .reduce((acc, clause) => esql.exp`${acc} OR ${clause}`);

  // MATCH_PHRASE before EVAL: entity is dropped so views keep a clean `_source`.
  return source.where`${phrases}`.pipe`EVAL ${entity} = ${buildCategorizeGroupExpression(
    entityFields
  )}`.where`${pairs}`.pipe`DROP ${entity}`
    .limit(limit)
    .print('basic');
}

async function detectFields({
  esClient,
  index,
  start,
  end,
  entityFields,
  signal,
}: {
  esClient: TracedElasticsearchClient;
  index: string | string[];
  start: number;
  end: number;
  entityFields: CategorizeGroupField[];
  signal?: AbortSignal;
}): Promise<{ messageField: string | undefined; entityFields: CategorizeGroupField[] }> {
  // Traced esql() hardcodes drop_null_columns: true, which prunes all columns from a LIMIT 0 probe.
  const columns = await getEsqlColumnSchema({
    esClient: esClient.client,
    index,
    start,
    end,
    fields: uniq([...MESSAGE_FIELD_CANDIDATES, ...entityFields.map(({ field }) => field)]),
    signal,
  });
  const textColumnNames = new Set(
    columns.filter((column) => column.type === 'text').map((column) => column.name)
  );
  const entityColumnNames = new Set(
    columns.filter((column) => ENTITY_FIELD_TYPES.has(column.type)).map((column) => column.name)
  );

  return {
    messageField: MESSAGE_FIELD_CANDIDATES.find((candidate) => textColumnNames.has(candidate)),
    entityFields: entityFields.filter(
      ({ field }) => entityColumnNames.has(field) && !MESSAGE_FIELD_CANDIDATES.includes(field)
    ),
  };
}

async function runEsqlCount({
  esClient,
  indices,
  start,
  end,
  field,
}: {
  esClient: TracedElasticsearchClient;
  indices: string[];
  start: number;
  end: number;
  field: string;
}): Promise<number> {
  const response = (await esClient.esql('diverse_sample_count', {
    query: buildCountQuery({ index: indices, start, end, populatedField: field }),
  })) as unknown as ESQLSearchResponse;
  const total = response.values[0]?.[0];

  return typeof total === 'number' ? total : 0;
}
