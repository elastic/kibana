/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import { esql } from '@elastic/esql';
import {
  buildCountQuery,
  categorizeTopPatterns,
  columnPath,
  esqlTimeRange,
  getEsqlColumnSchema,
  getEsqlSourceMetadata,
  parseEsqlSourceDocuments,
  type EsqlColumnSchema,
  type TimestampedSampleRow,
} from '@kbn/ai-tools';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { createTracedEsClient } from '@kbn/traced-es-client';
import { orderBy, uniqBy } from 'lodash';
import type { ComputedFeatureGeneratorOptions } from './types';

export const LOG_MESSAGE_FIELDS = ['message', 'body.text'] as const;
export const ERROR_DETAIL_FIELDS = [
  'error.message',
  'exception.message',
  'attributes.error.message',
  'attributes.exception.message',
] as const;
type MessageField = (typeof LOG_MESSAGE_FIELDS)[number] | (typeof ERROR_DETAIL_FIELDS)[number];
type Representative = TimestampedSampleRow & { field: MessageField };

// An OTel mapping exposes each pair as two columns over the same data.
const TWIN_FIELDS: Partial<Record<MessageField, MessageField>> = {
  'body.text': 'message',
  'attributes.error.message': 'error.message',
  'attributes.exception.message': 'exception.message',
};

export interface ErrorLogSamples {
  hits: Array<SearchHit<Record<string, unknown>>>;
  /** Fields whose patterns were searched; errors populating none of them are not covered. */
  categorizedFields: MessageField[];
}

export const NO_ERROR_LOG_SAMPLES: ErrorLogSamples = { hits: [], categorizedFields: [] };

const DOMINANT_BODY_FRACTION = 0.8;

function selectRepresentatives(candidates: Representative[], size: number): Representative[] {
  const ranked = orderBy(candidates, ['count', 'pattern', 'sample'], ['desc', 'asc', 'asc']);
  // One document can represent multiple patterns across fields or array values.
  return uniqBy(uniqBy(ranked, 'pattern'), 'sample').slice(0, size * 2);
}

export async function getErrorLogSamples({
  target: { samplingSource: index },
  start,
  end,
  esClient: client,
  logger,
  signal,
  kql,
  size,
  keepFields,
}: ComputedFeatureGeneratorOptions & {
  kql: string;
  size: number;
  keepFields: string[];
}): Promise<ErrorLogSamples> {
  const columns = await getEsqlColumnSchema({
    esClient: client,
    index,
    start,
    end,
    fields: keepFields,
    signal,
  });
  const types = new Map(columns.map(({ name, type }) => [name, type]));
  const isCategorizable = (field: MessageField) => {
    const type = types.get(field);
    return type === 'text' || type === 'keyword';
  };
  const bodyFields = LOG_MESSAGE_FIELDS.filter(isCategorizable);
  const detailFields = ERROR_DETAIL_FIELDS.filter(isCategorizable);
  if (!bodyFields.length && !detailFields.length) return NO_ERROR_LOG_SAMPLES;

  const esClient = createTracedEsClient({ client, logger, abortSignal: signal, plugin: 'streams' });
  const categorize = async (field: MessageField) => {
    const twin = TWIN_FIELDS[field];
    // The twin's own patterns already cover every document that holds it.
    const fieldKql = twin && isCategorizable(twin) ? `(${kql}) AND NOT ${twin}:*` : kql;
    // A filtered COUNT inside STATS loads the field for every error; WHERE pushes it down.
    const { values } = await esClient.esql<{ total: number }>('error_logs_count', {
      query: buildCountQuery({ index, start, end, kql: fieldKql, populatedField: field }),
    });
    const total = values[0]?.[0] ?? 0;
    const rows = await categorizeTopPatterns({
      esClient,
      indices: [index],
      start,
      end,
      kql: fieldKql,
      field,
      fieldType: types.get(field),
      size,
      total,
    });
    return { total, rows: rows.map((row) => ({ ...row, field })) };
  };

  const categorizedFields: MessageField[] = [...bodyFields];
  const bodies = await Promise.all(bodyFields.map(categorize));
  const candidates = bodies.flatMap(({ rows }) => rows);
  let selected = selectRepresentatives(candidates, size);
  // A dominant generic body can hide distinct failures even when the tail fills every slot.
  const hasDominantBody = bodies.some(({ total, rows }) =>
    rows.some(({ count }) => count > total * DOMINANT_BODY_FRACTION)
  );
  if (detailFields.length && (selected.length < size || hasDominantBody)) {
    signal.throwIfAborted();
    const details = await Promise.all(detailFields.map(categorize));
    categorizedFields.push(...detailFields);
    selected = selectRepresentatives([...candidates, ...details.flatMap(({ rows }) => rows)], size);
  }
  if (!selected.length) return { hits: [], categorizedFields };

  const query = buildRepresentativeQuery({ index, start, end, kql, columns, selected });
  const response = (await esClient.esql('error_logs_fetch', {
    query,
  })) as unknown as ESQLSearchResponse;
  const hits = parseEsqlSourceDocuments(response).map(({ source, id }) => ({
    _source: source,
    _index: '',
    _id: id,
  }));
  return { hits, categorizedFields };
}

function buildRepresentativeQuery({
  index,
  start,
  end,
  kql,
  columns,
  selected,
}: {
  index: string;
  start: number;
  end: number;
  kql: string;
  columns: EsqlColumnSchema[];
  selected: Representative[];
}): string {
  const metadata = getEsqlSourceMetadata([index]);
  // Keep the timestamp prefilter separate: an OR of pairs involving casts can force a full scan.
  const timestamps = [...new Set(selected.map(({ timestamp }) => timestamp))].map((ts) =>
    esql.str(ts)
  );
  // A first-match CASE would hide every other match sharing a timestamp and common message.
  const ranks = selected.map((_, rank) => esql.num(rank));
  const cases = selected.flatMap(({ field, timestamp, sample, truncated }, rank) => {
    const column = esql.col(columnPath(field));
    // A prefix cannot be looked up in a multivalued field: such a representative is not fetched.
    const matchesSample = truncated
      ? esql.exp`STARTS_WITH(${column}::keyword, ${esql.str(sample)})`
      : esql.exp`MV_CONTAINS(${column}::keyword, ${esql.str(sample)})`;
    return [
      esql.exp`_ns_rank == ${esql.num(rank)}`,
      esql.exp`@timestamp == ${esql.str(timestamp)} AND ${matchesSample}`,
    ];
  });
  let query = esql.from([index], metadata).where`${esqlTimeRange(start, end)}`
    .where`KQL(${esql.str(kql)})`.where`@timestamp IN (${timestamps})`
    .pipe`EVAL _ns_rank = [${ranks}]`.pipe`MV_EXPAND _ns_rank`.where`CASE(${cases})`
    .pipe`LIMIT 1 BY _ns_rank`.pipe`SORT _ns_rank ASC`;
  if (!metadata.length) {
    const casts = columns.flatMap(({ name, suggestedCast }) => {
      if (suggestedCast !== 'keyword') return [];
      const column = esql.col(columnPath(name));
      return [esql.exp`${column} = ${column}::keyword`];
    });
    if (casts.length) {
      query = query.pipe`EVAL ${casts}`;
    }
  }
  const projection = metadata.length ? metadata : columns.map(({ name }) => name);
  return query
    .keep('@timestamp', ...projection.filter((name) => name !== '@timestamp').map(columnPath))
    .limit(selected.length)
    .print('basic');
}
