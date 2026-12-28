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
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { termQuery } from '@kbn/es-query';
import type { JsonObject } from '@kbn/utility-types';
import { z, lazySchema } from '@kbn/zod/v4';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  BROWSER_TAB_ID,
  EVENT_REPLAY_EVENT,
  REPLAY_CHUNK_COUNT,
  REPLAY_CHUNK_INDEX,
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
import { sessionIdVariants } from '../../services/sessions/mobile_summary_queries';
import { attributeString } from './event_fields';
import { groupByEvent, isComplete, toEvent, toRecord } from './replay_events';
import type { ReadEvent } from './replay_events';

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

/** Longest id a cursor or replay segment carries; generated ids are far shorter. */
export const REPLAY_SEGMENT_ID_MAX_LENGTH = 256;
const CURSOR_ID_MAX_LENGTH = REPLAY_SEGMENT_ID_MAX_LENGTH;

/** Event type for rrweb `EventType.Custom`, used by mobile B2 MP4 video segment envelopes. */
const CUSTOM_EVENT_TYPE = 5;
const VIDEO_EVENT_TAG = 'video';
const VIDEO_MP4_MIME = 'video/mp4';
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const BYTE_RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/i;

/** Same-origin path serving raw MP4 bytes for one mobile replay video segment. */
export const buildSessionReplayVideoUrl = ({
  basePath,
  serviceName,
  sessionId,
  segmentId,
  sequence,
  cluster,
}: {
  basePath: string;
  serviceName: string;
  sessionId: string;
  segmentId: string;
  sequence: number;
  cluster?: string;
}): string => {
  const normalizedBase = basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
  const path =
    `${normalizedBase}/internal/digital_experience/applications/` +
    `${encodeURIComponent(serviceName)}/sessions/${encodeURIComponent(sessionId)}` +
    `/replay/video/${encodeURIComponent(segmentId)}/${sequence}`;
  // Native <video> requests cannot send x-elastic-internal-origin; Kibana's router accepts and strips this query param.
  const query = new URLSearchParams({ elasticInternalOrigin: 'true' });
  if (cluster) {
    query.set('cluster', cluster);
  }
  return `${path}?${query.toString()}`;
};

export type ParsedByteRange =
  | { readonly kind: 'valid'; readonly start: number; readonly end: number }
  | { readonly kind: 'unsatisfiable' };

/**
 * Parses a single HTTP `Range` byte-range header (RFC 9110 §14.1.2) against `totalLength`.
 * Multi-range requests and malformed or out-of-bounds specs are treated as unsatisfiable (`416`).
 */
export const parseByteRange = (rangeHeader: string, totalLength: number): ParsedByteRange => {
  if (totalLength <= 0) {
    return { kind: 'unsatisfiable' };
  }
  const match = BYTE_RANGE_PATTERN.exec(rangeHeader.trim());
  if (!match) {
    return { kind: 'unsatisfiable' };
  }
  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') {
    return { kind: 'unsatisfiable' };
  }
  if (startStr === '') {
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: 'unsatisfiable' };
    }
    const start = Math.max(totalLength - suffixLength, 0);
    return { kind: 'valid', start, end: totalLength - 1 };
  }
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalLength) {
    return { kind: 'unsatisfiable' };
  }
  if (endStr === '') {
    return { kind: 'valid', start, end: totalLength - 1 };
  }
  const requestedEnd = Number(endStr);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return { kind: 'unsatisfiable' };
  }
  return { kind: 'valid', start, end: Math.min(requestedEnd, totalLength - 1) };
};

const isJsonRecord = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const decodeVideoBase64 = (base64: string): Buffer | null => {
  const normalized = base64.replace(/\s+/g, '');
  if (normalized.length === 0 || normalized.length % 4 !== 0 || !BASE64_PATTERN.test(normalized)) {
    return null;
  }
  const decoded = Buffer.from(normalized, 'base64');
  return decoded.byteLength > 0 ? decoded : null;
};

/**
 * Replaces inline base64 MP4 bytes on a stored mobile video event with a same-origin video URL so
 * `/replay/events` stays lean and `<video>` loads from `'self'` without `blob:` CSP exceptions.
 */
const rewriteVideoEvent = (event: JsonObject, videoUrl: string): JsonObject => {
  if (event.type !== CUSTOM_EVENT_TYPE || !isJsonRecord(event.data)) {
    return event;
  }
  if (event.data.tag !== VIDEO_EVENT_TAG || !isJsonRecord(event.data.payload)) {
    return event;
  }
  const { data: base64Data, url: _untrustedUrl, ...restPayload } = event.data.payload;
  const hasValidVideoData =
    typeof restPayload.mime === 'string' &&
    restPayload.mime.toLowerCase() === VIDEO_MP4_MIME &&
    typeof base64Data === 'string' &&
    base64Data.trim().length > 0;
  return {
    ...event,
    data: {
      ...event.data,
      payload: hasValidVideoData ? { ...restPayload, url: videoUrl } : restPayload,
    },
  };
};

/**
 * Where a page starts: the browser tab whose segments are played, and the sort values of the last
 * record read, one per `REPLAY_SORT` entry. The tab is chosen once, on the first page, so that
 * later pages cannot mix the segments of other tabs into the stream.
 */
const cursorSchema = lazySchema(() =>
  z.object({
    tabId: z.string().max(CURSOR_ID_MAX_LENGTH).optional(),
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

const searchReplay = async (
  client: ElasticsearchClient,
  { replay }: DigitalExperienceIndices,
  size: number,
  query: QueryDslQueryContainer[],
  options: { fields: string[]; sort?: SortCombinations[]; searchAfter?: SortResults }
) => {
  const response = await client.search({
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
  // Mobile summaries lowercase session IDs while EDOT iOS keeps uppercase UUIDs on raw events.
  { terms: { [SOURCE_SESSION_ID_FIELD]: sessionIdVariants([sessionId]) } },
  ...termQuery(SOURCE_SERVICE_NAME_FIELD, serviceName),
];

/**
 * The browser tab whose recording the player plays for a session, or `undefined` when the session
 * has no recording to play. Anything drawn on the replay belongs to this tab.
 */
export const getReplayTabId = (
  client: ElasticsearchClient,
  {
    serviceName,
    sessionId,
    indices,
  }: { serviceName: string; sessionId: string; indices: DigitalExperienceIndices }
): Promise<string | undefined> =>
  firstTabId(client, indices, sessionFilterOf(serviceName, sessionId));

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
    cursor,
    logger,
    indices,
    basePath = '',
    cluster,
  }: {
    serviceName: string;
    sessionId: string;
    cursor?: string;
    logger?: Logger;
    /** The index expressions the recording is read from: a session's records are on one cluster. */
    indices: DigitalExperienceIndices;
    /** Resolved Kibana base path (server basePath + space prefix) for same-origin video URLs. */
    basePath?: string;
    /** Remote cluster query parameter to preserve on same-origin video URLs. */
    cluster?: string;
  }
): Promise<SessionReplayEventsResponse> => {
  const sessionFilter = sessionFilterOf(serviceName, sessionId);
  const position = cursor ? decodeCursor(cursor) : undefined;
  const tabId = position ? position.tabId : await firstTabId(client, indices, sessionFilter);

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
  for (const group of candidateGroups) {
    if (pageBytes >= SESSION_REPLAY_PAGE_MAX_BYTES) {
      break;
    }
    readGroups++;
    const read: ReadEvent | null = isComplete(group) ? toEvent(group) : null;
    if (read) {
      const videoUrl = buildSessionReplayVideoUrl({
        basePath,
        serviceName,
        sessionId,
        segmentId: group[0].segmentId,
        sequence: group[0].sequence,
        cluster,
      });
      events.push(rewriteVideoEvent(read.event, videoUrl));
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
    nextCursor: hasMore && after ? encodeCursor({ tabId, after }) : undefined,
  };
};

/**
 * Loads and decodes the raw MP4 bytes for a single mobile replay video segment, or returns `null`
 * when the segment does not exist, is incomplete, or does not contain a valid `video/mp4` payload.
 */
export const getSessionReplayVideo = async (
  client: ElasticsearchClient,
  {
    serviceName,
    sessionId,
    segmentId,
    sequence,
    indices,
  }: {
    serviceName: string;
    sessionId: string;
    segmentId: string;
    sequence: number;
    indices: DigitalExperienceIndices;
  }
): Promise<Buffer | null> => {
  const response = await searchReplay(
    client,
    indices,
    SESSION_REPLAY_PAGE_RECORDS,
    [
      ...replayEventFilter(sessionFilterOf(serviceName, sessionId)),
      ...termQuery(attributeField(REPLAY_SEGMENT_ID), segmentId),
      ...termQuery(attributeField(REPLAY_SEQUENCE), sequence),
    ],
    {
      fields: REPLAY_FIELDS,
      sort: [
        {
          [attributeField(REPLAY_CHUNK_INDEX)]: { order: 'asc', unmapped_type: 'long', missing: 0 },
        },
      ],
    }
  );
  const groups = groupByEvent(response.hits.hits.flatMap((hit) => toRecord(hit) ?? []));
  const matching = groups.find(
    (group) => group[0].segmentId === segmentId && group[0].sequence === sequence
  );
  if (!matching || !isComplete(matching)) {
    return null;
  }
  const read = toEvent(matching);
  if (!read) {
    return null;
  }
  const { event } = read;
  if (event.type !== CUSTOM_EVENT_TYPE || !isJsonRecord(event.data)) {
    return null;
  }
  if (event.data.tag !== VIDEO_EVENT_TAG || !isJsonRecord(event.data.payload)) {
    return null;
  }
  const { mime, data } = event.data.payload;
  if (
    typeof mime !== 'string' ||
    mime.toLowerCase() !== VIDEO_MP4_MIME ||
    typeof data !== 'string'
  ) {
    return null;
  }
  return decodeVideoBase64(data);
};
