/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable, pipeline } from 'stream';
import { createGzip } from 'zlib';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { AI_INDEX_EXPORT_AS_OF_MARGIN_MS, AI_INDEX_EXPORT_PAGE_SIZE } from '../../common/constants';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import { AiIndexQueryResponseTooLargeError } from './errors';
import { executeAiIndexQuery } from './query';

/** The fields an export carries. AI indices vary in shape, so one that lacks a field leaves it out. */
const EXPORT_FIELDS = [
  'id',
  'type',
  'title',
  'description',
  'tags',
  'content',
  'updated_at',
] as const;
type ExportField = (typeof EXPORT_FIELDS)[number];

/** One Knowledge Indicator as an export line. */
export interface AiIndexExportItem {
  id: string;
  type?: string;
  title?: string;
  description?: string;
  tags?: string[];
  content?: string;
  updated_at?: string;
}

export interface AiIndexExport {
  /**
   * A minute before the read started: every change made before it is in `items`. The margin covers
   * a write that was not searchable yet and clocks that differ between Kibana nodes.
   */
  asOf: string;
  items: AsyncGenerator<AiIndexExportItem>;
}

export interface ExportAiIndexParams {
  esClient: ElasticsearchClient;
  spaceId: string;
  aiIndex: AiIndexItem;
  userId?: string;
}

const toOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** ES|QL returns one tag as a string and several as a list. */
const toTags = (value: unknown): string[] | undefined => {
  const tags = (Array.isArray(value) ? value : [value]).filter(
    (tag): tag is string => typeof tag === 'string'
  );
  return tags.length > 0 ? tags : undefined;
};

const toExportItem = (row: Record<string, unknown>): AiIndexExportItem | undefined => {
  const { id, type, title, description, tags, content, updated_at: updatedAt } = row;
  if (typeof id !== 'string') {
    return undefined;
  }
  const item: AiIndexExportItem = {
    id,
    type: toOptionalString(type),
    title: toOptionalString(title),
    description: toOptionalString(description),
    tags: toTags(tags),
    content: toOptionalString(content),
    updated_at: toOptionalString(updatedAt),
  };
  return item;
};

const exportableFields = async (
  esClient: ElasticsearchClient,
  target: string
): Promise<ExportField[]> => {
  const { fields } = await esClient.fieldCaps({
    index: target,
    fields: [...EXPORT_FIELDS],
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  return EXPORT_FIELDS.filter((field) => fields[field] !== undefined);
};

const readPage = async (
  { esClient, spaceId, aiIndex, userId }: ExportAiIndexParams,
  fields: ExportField[],
  size: number,
  after?: string
): Promise<Array<Record<string, unknown>>> => {
  const where = after === undefined ? '' : ' | WHERE id > ?after';
  // Two documents can share an `id` in a plain index: the newest comes first and is the one kept.
  const sort = fields.includes('updated_at') ? 'id ASC, updated_at DESC NULLS LAST' : 'id ASC';
  const { columns, values } = await executeAiIndexQuery({
    esClient,
    spaceId,
    query: `FROM ${aiIndex.dest.value}${where} | KEEP ${fields.join(', ')} | SORT ${sort}`,
    params: after === undefined ? undefined : { after },
    limit: size,
    user_id: userId,
    aiIndexDests: [aiIndex.dest],
    // A snapshot that silently lacks a shard's items would pass for the whole AI index.
    allowPartialResults: false,
  });
  return values.map((row) => Object.fromEntries(columns.map(({ name }, i) => [name, row[i]])));
};

/**
 * Pages through the AI index in `id` order and yields one item per `id`. A page too large to return
 * is read again in halves.
 */
async function* readItems(
  params: ExportAiIndexParams,
  fields: ExportField[]
): AsyncGenerator<AiIndexExportItem> {
  let size = AI_INDEX_EXPORT_PAGE_SIZE;
  let after: string | undefined;
  while (true) {
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await readPage(params, fields, size, after);
    } catch (error) {
      if (error instanceof AiIndexQueryResponseTooLargeError && size > 1) {
        size = Math.ceil(size / 2);
        continue;
      }
      throw error;
    }
    let last: string | undefined;
    for (const row of rows) {
      const item = toExportItem(row);
      if (item && item.id !== last) {
        last = item.id;
        yield item;
      }
    }
    if (rows.length < size || last === undefined) {
      return;
    }
    after = last;
  }
}

async function* startingWith(
  first: IteratorResult<AiIndexExportItem>,
  rest: AsyncGenerator<AiIndexExportItem>
): AsyncGenerator<AiIndexExportItem> {
  if (first.done) {
    return;
  }
  yield first.value;
  yield* rest;
}

async function* noItems(): AsyncGenerator<AiIndexExportItem> {}

/**
 * Reads every live Knowledge Indicator of an AI index, with the lifecycle, space and user filters
 * `_query` applies. The first page is read before this returns, so an AI index that cannot be read
 * fails here and not halfway through a response.
 */
export const exportAiIndex = async (params: ExportAiIndexParams): Promise<AiIndexExport> => {
  const asOf = new Date(Date.now() - AI_INDEX_EXPORT_AS_OF_MARGIN_MS).toISOString();
  const fields = await exportableFields(params.esClient, params.aiIndex.dest.value);
  // Without ids there is nothing to page by: the AI index is empty or holds something else.
  const items = fields.includes('id') ? readItems(params, fields) : noItems();
  const first = await items.next();
  return { asOf, items: startingWith(first, items) };
};

async function* toLines(aiIndexId: string, { asOf, items }: AiIndexExport): AsyncGenerator<string> {
  yield `${JSON.stringify({ snapshot: { ai_index: aiIndexId, as_of: asOf } })}\n`;
  let count = 0;
  for await (const item of items) {
    count += 1;
    yield `${JSON.stringify(item)}\n`;
  }
  // The last line: a reader that does not find it knows the stream was cut short.
  yield `${JSON.stringify({ end: { items: count } })}\n`;
}

/** An export as a gzip stream of NDJSON: a `snapshot` line, one line per item, then an `end` line. */
export const toSnapshotStream = (
  aiIndexId: string,
  snapshot: AiIndexExport,
  logger: Logger
): Readable => {
  const gzip = createGzip();
  // A failed read destroys the gzip stream, so the response is cut off and never ends cleanly.
  pipeline(Readable.from(toLines(aiIndexId, snapshot)), gzip, (error) => {
    if (!error) {
      return;
    }
    if (error.code === 'ERR_STREAM_PREMATURE_CLOSE') {
      logger.debug(`Export of AI index [${aiIndexId}] was closed by its reader before the end`);
      return;
    }
    logger.error(`Export of AI index [${aiIndexId}] was cut short: ${error.message}`);
  });
  return gzip;
};
