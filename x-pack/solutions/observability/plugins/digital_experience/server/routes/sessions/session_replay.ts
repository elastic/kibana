/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsAggregationContainer,
  QueryDslQueryContainer,
  SearchResponse,
  SortCombinations,
  SortResults,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { termQuery } from '@kbn/es-query';
import type { JsonObject } from '@kbn/utility-types';
import { z, lazySchema } from '@kbn/zod/v4';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  BROWSER_TAB_ID,
  EVENT_REPLAY_EVENT,
  EVENT_REPLAY_START,
  REPLAY_CHUNK_COUNT,
  REPLAY_CHUNK_INDEX,
  REPLAY_EVENT_TYPE,
  REPLAY_PACKED,
  REPLAY_SEGMENT_ID,
  REPLAY_SEQUENCE,
  REPLAY_TRIGGER,
  attributeField,
} from '../../../common/otel_data';
import {
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import type {
  SessionReplayEventsResponse,
  SessionReplayTab,
  SessionReplayTrigger,
} from '../../../common/sessions';
import { attributeString } from './event_fields';
import type { OtelEventFields } from './event_fields';
import { groupByEvent, isComplete, toEvent, toRecord } from './replay_events';
import type { ReadEvent } from './replay_events';
import { EVENT_TYPE_FULL_SNAPSHOT, followSegment } from './replay_playable';
import type { PlayingSegment } from './replay_playable';

/**
 * Replay records read per page. Records are at most one chunk (256 KiB) large, and most are a
 * small fraction of it.
 */
export const SESSION_REPLAY_PAGE_RECORDS = 200;

/**
 * Size of the events one page reads, in the bytes of their JSON. A page that reaches it ends
 * after the event that did and carries on from the next one, so the memory one request can use
 * does not depend on what the records in the index claim to hold.
 */
export const SESSION_REPLAY_PAGE_MAX_BYTES = 32 * 1024 * 1024;

/** A cursor that does not decode to a position in the recording of a session. */
export class InvalidReplayCursorError extends Error {
  constructor() {
    super('Invalid replay cursor');
    this.name = 'InvalidReplayCursorError';
  }
}

/** Longest id a cursor carries; the ids of tabs and segments are generated and far shorter. */
const CURSOR_ID_MAX_LENGTH = 256;

/**
 * Where a page starts: the browser tab whose segments are played, the segment whose first full
 * snapshot was read last, and the sort values of the last record read, one per `REPLAY_SORT`
 * entry. The tab is chosen once, on the first page, so that later pages cannot mix the segments
 * of other tabs into the stream.
 */
const cursorSchema = lazySchema(() =>
  z.object({
    tabId: z.string().max(CURSOR_ID_MAX_LENGTH).optional(),
    playing: z.string().max(CURSOR_ID_MAX_LENGTH).optional(),
    after: z.tuple([z.number(), z.string().max(CURSOR_ID_MAX_LENGTH), z.number(), z.number()]),
  })
);
type ReplayCursor = z.infer<typeof cursorSchema>;
type CursorPosition = ReplayCursor['after'];

const encodeCursor = (cursor: ReplayCursor): string =>
  Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

const decodeCursor = (encoded: string): ReplayCursor => {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
  } catch {
    throw new InvalidReplayCursorError();
  }
};

/** The position a record's sort values give, or undefined when they are not those of `REPLAY_SORT`. */
const toCursorPosition = (sort: SortResults): CursorPosition | undefined => {
  const [timestamp, segmentId, sequence, chunkIndex] = sort;
  return typeof timestamp === 'number' &&
    typeof segmentId === 'string' &&
    typeof sequence === 'number' &&
    typeof chunkIndex === 'number'
    ? [timestamp, segmentId, sequence, chunkIndex]
    : undefined;
};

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

const searchReplay = async <TAggregations = undefined>(
  client: ElasticsearchClient,
  { replay }: DigitalExperienceIndices,
  size: number,
  query: QueryDslQueryContainer[],
  options: {
    fields: string[];
    sort?: SortCombinations[];
    searchAfter?: SortResults;
    aggregations?: Record<string, AggregationsAggregationContainer>;
  }
): Promise<SearchResponse<unknown, TAggregations>> => {
  const response = await client.search<unknown, TAggregations>({
    index: replay,
    ignore_unavailable: true,
    allow_no_indices: true,
    size,
    track_total_hits: false,
    _source: false,
    fields: options.fields,
    sort: options.sort ?? [{ '@timestamp': { order: 'asc', unmapped_type: 'date' } }],
    search_after: options.searchAfter,
    query: { bool: { filter: query } },
    aggs: options.aggregations,
  });
  // An incomplete answer would look like the end of the recording or skip events, so it fails
  // the page and the player retries it. A cluster the search skipped (`skip_unavailable`) is one:
  // it answers with no hit and no failed shard, which the player would take for the end.
  const unreachableClusters = Object.entries(response._clusters?.details ?? {})
    .filter(([, { status }]) => status === 'skipped' || status === 'failed')
    .map(([name]) => name);
  if (
    response._shards.failed > 0 ||
    response.timed_out ||
    (response._clusters?.skipped ?? 0) > 0 ||
    (response._clusters?.failed ?? 0) > 0 ||
    unreachableClusters.length > 0
  ) {
    throw new Error(
      `The replay search was incomplete: ${response._shards.failed} shard failure(s), timed out: ${
        response.timed_out
      }, skipped or failed clusters: ${unreachableClusters.join(', ') || 'none'}`
    );
  }
  return response;
};

/** Replay events that can be placed in a recording: they name their segment and their sequence. */
const replayEventFilter = (sessionFilter: QueryDslQueryContainer[]): QueryDslQueryContainer[] => [
  ...sessionFilter,
  ...termQuery('event_name', EVENT_REPLAY_EVENT),
  { exists: { field: attributeField(REPLAY_SEGMENT_ID) } },
  { exists: { field: attributeField(REPLAY_SEQUENCE) } },
];

/**
 * The tab of the first replay event of the session: the recording the player starts with.
 * Sessions with records of several tabs have one recording per tab, and only the first is
 * played. A tab that started a segment but sent no event has nothing to play and is not chosen.
 */
const firstTabId = async (
  client: ElasticsearchClient,
  indices: DigitalExperienceIndices,
  sessionFilter: QueryDslQueryContainer[]
): Promise<string | undefined> => {
  const response = await searchReplay(client, indices, 1, replayEventFilter(sessionFilter), {
    fields: [attributeField(BROWSER_TAB_ID)],
  });
  const [hit] = response.hits.hits;
  return hit?.fields ? (attributeString(hit.fields, BROWSER_TAB_ID) ?? undefined) : undefined;
};

const sessionFilterOf = (serviceName: string, sessionId: string): QueryDslQueryContainer[] => [
  ...termQuery(SOURCE_SESSION_ID_FIELD, sessionId),
  ...termQuery(SOURCE_SERVICE_NAME_FIELD, serviceName),
];

/** Most tabs of a session that are listed; a session has a handful. */
export const SESSION_REPLAY_TABS_MAX = 20;

interface ReplayTabsAggregations {
  tabs: {
    buckets: Array<{
      key: string;
      events: {
        first: { value: number | null };
        last: { value: number | null };
        segments: { value: number };
      };
      snapshots: { segments: { value: number } };
      starts: { first: { hits: { hits: Array<{ fields?: OtelEventFields }> } } };
    }>;
  };
}

const toTrigger = (value: string | null): SessionReplayTrigger | null =>
  value === 'sampled' || value === 'error' ? value : null;

/**
 * The browser tabs that recorded a session, in the order they started, each with the page loads it
 * recorded, how many of them can be played, and how its recording was started. One search with
 * aggregations, which reads no event body.
 */
export const getReplayTabs = async (
  client: ElasticsearchClient,
  {
    serviceName,
    sessionId,
    indices,
  }: { serviceName: string; sessionId: string; indices: DigitalExperienceIndices }
): Promise<SessionReplayTab[]> => {
  const replayEvents = replayEventFilter([]);
  const response = await searchReplay<ReplayTabsAggregations>(
    client,
    indices,
    0,
    [
      ...sessionFilterOf(serviceName, sessionId),
      { terms: { event_name: [EVENT_REPLAY_EVENT, EVENT_REPLAY_START] } },
      { exists: { field: attributeField(BROWSER_TAB_ID) } },
    ],
    {
      fields: [],
      aggregations: {
        tabs: {
          terms: {
            field: attributeField(BROWSER_TAB_ID),
            size: SESSION_REPLAY_TABS_MAX,
            order: { 'events>first': 'asc' },
          },
          aggs: {
            events: {
              filter: { bool: { filter: replayEvents } },
              aggs: {
                first: { min: { field: '@timestamp' } },
                last: { max: { field: '@timestamp' } },
                segments: { cardinality: { field: attributeField(REPLAY_SEGMENT_ID) } },
              },
            },
            snapshots: {
              filter: {
                bool: {
                  filter: [
                    ...replayEvents,
                    ...termQuery(attributeField(REPLAY_EVENT_TYPE), EVENT_TYPE_FULL_SNAPSHOT),
                  ],
                },
              },
              aggs: {
                segments: { cardinality: { field: attributeField(REPLAY_SEGMENT_ID) } },
              },
            },
            starts: {
              filter: { term: { event_name: EVENT_REPLAY_START } },
              aggs: {
                first: {
                  top_hits: {
                    size: 1,
                    sort: [{ '@timestamp': { order: 'asc', unmapped_type: 'date' } }],
                    _source: false,
                    fields: [attributeField(REPLAY_TRIGGER)],
                  },
                },
              },
            },
          },
        },
      },
    }
  );
  return (response.aggregations?.tabs.buckets ?? []).flatMap(
    ({ key, events, snapshots, starts }) => {
      const { first, last, segments } = events;
      // A tab with start records and no event has nothing to play and is not listed.
      if (first.value === null || last.value === null || segments.value === 0) {
        return [];
      }
      const startFields = starts.first.hits.hits[0]?.fields;
      return [
        {
          tabId: key,
          startTimestamp: first.value,
          endTimestamp: last.value,
          segments: segments.value,
          playableSegments: snapshots.segments.value,
          trigger: toTrigger(startFields ? attributeString(startFields, REPLAY_TRIGGER) : null),
        },
      ];
    }
  );
};

/**
 * One page of the recording of a session: its rrweb events in recording order, of the first
 * browser tab that recorded. A page is a number of records, so it ends where a record does: an
 * event that continues on the next page is left to it. An event with a missing chunk, that
 * cannot be read or that is too large is left out.
 */
export const getSessionReplayEvents = async (
  client: ElasticsearchClient,
  {
    serviceName,
    sessionId,
    tabId: requestedTabId,
    cursor,
    logger,
    indices,
  }: {
    serviceName: string;
    sessionId: string;
    /** The tab to play; the session's first when absent. Later pages keep the tab of the first. */
    tabId?: string;
    cursor?: string;
    logger?: Logger;
    /** The index expressions the recording is read from: a session's records are on one cluster. */
    indices: DigitalExperienceIndices;
  }
): Promise<SessionReplayEventsResponse> => {
  const sessionFilter = sessionFilterOf(serviceName, sessionId);
  const position = cursor ? decodeCursor(cursor) : undefined;
  const tabId = position
    ? position.tabId
    : (requestedTabId ?? (await firstTabId(client, indices, sessionFilter)));

  const response = await searchReplay(
    client,
    indices,
    SESSION_REPLAY_PAGE_RECORDS,
    [
      ...replayEventFilter(sessionFilter),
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
  const candidateGroups = endsInsideEvent ? groups.slice(0, -1) : groups;

  const events: JsonObject[] = [];
  let pageBytes = 0;
  let readGroups = 0;
  let skippedEvents = 0;
  let unplayedEvents = 0;
  let playing: PlayingSegment = position?.playing;
  for (const group of candidateGroups) {
    if (pageBytes >= SESSION_REPLAY_PAGE_MAX_BYTES) {
      break;
    }
    readGroups++;
    const read: ReadEvent | null = isComplete(group) ? toEvent(group) : null;
    if (read) {
      const followed = followSegment(playing, group[0].segmentId, read.event);
      playing = followed.playing;
      if (followed.keep) {
        events.push(read.event);
      } else {
        unplayedEvents++;
      }
      pageBytes += read.bytes;
    } else {
      skippedEvents++;
    }
  }
  if (skippedEvents > 0) {
    logger?.debug(
      `Skipped ${skippedEvents} replay event(s) of session [${sessionId}] that were incomplete, unreadable or too large`
    );
  }
  if (unplayedEvents > 0) {
    logger?.debug(
      `Left out ${unplayedEvents} replay event(s) of session [${sessionId}] that come before the first full snapshot of their segment`
    );
  }

  // The page ends after the last event it read when it stopped before the last record it got.
  const endsEarly = endsInsideEvent || readGroups < candidateGroups.length;
  const lastReadGroup = candidateGroups[readGroups - 1];
  const lastSort = endsEarly
    ? lastReadGroup?.[lastReadGroup.length - 1].sort
    : hits[hits.length - 1]?.sort;
  const after = lastSort ? toCursorPosition(lastSort) : undefined;
  const hasMore = isFullPage || endsEarly;
  if (hasMore && !after) {
    throw new Error('The last replay record of the page has no sort position');
  }
  return {
    events,
    nextCursor: hasMore && after ? encodeCursor({ tabId, playing, after }) : undefined,
  };
};
