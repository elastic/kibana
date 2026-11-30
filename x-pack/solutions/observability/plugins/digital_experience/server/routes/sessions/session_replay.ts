/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  QueryDslQueryContainer,
  SortCombinations,
  SortResults,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { termQuery } from '@kbn/es-query';
import type { JsonObject } from '@kbn/utility-types';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  BROWSER_TAB_ID,
  EVENT_REPLAY_EVENT,
  EVENT_REPLAY_START,
  REPLAY_CHUNK_COUNT,
  REPLAY_CHUNK_INDEX,
  REPLAY_INDEX,
  REPLAY_PACKED,
  REPLAY_SEGMENT_ID,
  REPLAY_SEQUENCE,
  attributeField,
} from '../../../common/otel_data';
import {
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import type { SessionReplayEventsResponse } from '../../../common/sessions';
import { attributeString } from './event_fields';
import { groupByEvent, isComplete, toEvent, toRecord } from './replay_events';

/**
 * Replay records read per page. Records are at most one chunk (256 KiB) large, and most are a
 * small fraction of it.
 */
export const SESSION_REPLAY_PAGE_RECORDS = 200;

/** A cursor that does not decode to a position in the recording of a session. */
export class InvalidReplayCursorError extends Error {
  constructor() {
    super('Invalid replay cursor');
    this.name = 'InvalidReplayCursorError';
  }
}

/**
 * Where a page starts: the browser tab whose segments are played, and the sort values of the last
 * record read. The tab is chosen once, on the first page, so that later pages cannot mix the
 * segments of other tabs into the stream.
 */
const cursorSchema = lazySchema(() =>
  z.object({
    tabId: z.string().optional(),
    after: z.array(z.union([z.string(), z.number()])).min(1),
  })
);
type ReplayCursor = z.infer<typeof cursorSchema>;

const encodeCursor = (cursor: ReplayCursor): string =>
  Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

const decodeCursor = (encoded: string): ReplayCursor => {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
  } catch {
    throw new InvalidReplayCursorError();
  }
};

/** The sort values a cursor can carry, which are strings and numbers. */
const toCursorValues = (sort: SortResults): Array<string | number> =>
  sort.flatMap((value) => (typeof value === 'string' || typeof value === 'number' ? [value] : []));

/**
 * Events in recording order: segments by time, an event by its sequence in the segment and its
 * chunks by their index. Unchunked records have no chunk index, which sorts as 0, so no sort
 * value is an unbounded number a cursor could not carry.
 */
const REPLAY_SORT: SortCombinations[] = [
  { '@timestamp': { order: 'asc', unmapped_type: 'date' } },
  { [attributeField(REPLAY_SEGMENT_ID)]: { order: 'asc', unmapped_type: 'keyword' } },
  { [attributeField(REPLAY_SEQUENCE)]: { order: 'asc', unmapped_type: 'long', missing: 0 } },
  { [attributeField(REPLAY_CHUNK_INDEX)]: { order: 'asc', unmapped_type: 'long', missing: 0 } },
];

const REPLAY_FIELDS = [
  'message',
  attributeField(REPLAY_SEGMENT_ID),
  attributeField(REPLAY_SEQUENCE),
  attributeField(REPLAY_CHUNK_INDEX),
  attributeField(REPLAY_CHUNK_COUNT),
  attributeField(REPLAY_PACKED),
];

const searchReplay = (
  client: ElasticsearchClient,
  size: number,
  query: QueryDslQueryContainer[],
  options: { fields: string[]; sort?: SortCombinations[]; searchAfter?: SortResults }
) =>
  client.search({
    index: REPLAY_INDEX,
    ignore_unavailable: true,
    allow_no_indices: true,
    size,
    track_total_hits: false,
    _source: false,
    fields: options.fields,
    sort: options.sort ?? [{ '@timestamp': { order: 'asc', unmapped_type: 'date' } }],
    search_after: options.searchAfter,
    query: { bool: { filter: query } },
  });

/**
 * The tab of the first record of the session: the recording the player starts with. Sessions
 * with records of several tabs have one recording per tab, and only the first is played.
 */
const firstTabId = async (
  client: ElasticsearchClient,
  sessionFilter: QueryDslQueryContainer[]
): Promise<string | undefined> => {
  const response = await searchReplay(
    client,
    1,
    [...sessionFilter, { terms: { event_name: [EVENT_REPLAY_START, EVENT_REPLAY_EVENT] } }],
    { fields: [attributeField(BROWSER_TAB_ID)] }
  );
  const [hit] = response.hits.hits;
  return hit?.fields ? (attributeString(hit.fields, BROWSER_TAB_ID) ?? undefined) : undefined;
};

/**
 * One page of the recording of a session: its rrweb events in recording order, of the first
 * browser tab that recorded. A page is a number of records, so it ends where a record does: an
 * event that continues on the next page is left to it. An event with a missing chunk, or that
 * cannot be read, is left out.
 */
export const getSessionReplayEvents = async (
  client: ElasticsearchClient,
  { serviceName, sessionId, cursor }: { serviceName: string; sessionId: string; cursor?: string }
): Promise<SessionReplayEventsResponse> => {
  const sessionFilter = [
    ...termQuery(SOURCE_SESSION_ID_FIELD, sessionId),
    ...termQuery(SOURCE_SERVICE_NAME_FIELD, serviceName),
  ];
  const position = cursor ? decodeCursor(cursor) : undefined;
  const tabId = position ? position.tabId : await firstTabId(client, sessionFilter);

  const response = await searchReplay(
    client,
    SESSION_REPLAY_PAGE_RECORDS,
    [
      ...sessionFilter,
      ...termQuery('event_name', EVENT_REPLAY_EVENT),
      ...(tabId ? termQuery(attributeField(BROWSER_TAB_ID), tabId) : []),
    ],
    { fields: REPLAY_FIELDS, sort: REPLAY_SORT, searchAfter: position?.after }
  );
  const { hits } = response.hits;
  const isFullPage = hits.length === SESSION_REPLAY_PAGE_RECORDS;
  const groups = groupByEvent(hits.flatMap((hit) => toRecord(hit) ?? []));

  // A full page may end inside an event, whose other chunks are on the next page. It is read
  // again from its first chunk then, unless it is all the page holds, which no event of a
  // recording is: its records are skipped rather than read again forever.
  const endsInsideEvent = isFullPage && groups.length > 1 && !isComplete(groups[groups.length - 1]);
  const readGroups = endsInsideEvent ? groups.slice(0, -1) : groups;
  const lastReadGroup = readGroups[readGroups.length - 1];
  const after = toCursorValues(
    (endsInsideEvent
      ? lastReadGroup[lastReadGroup.length - 1].sort
      : hits[hits.length - 1]?.sort) ?? []
  );

  const events: JsonObject[] = [];
  for (const group of readGroups) {
    const event = isComplete(group) ? toEvent(group) : null;
    if (event) {
      events.push(event);
    }
  }
  return {
    events,
    nextCursor: isFullPage && after.length > 0 ? encodeCursor({ tabId, after }) : undefined,
  };
};
