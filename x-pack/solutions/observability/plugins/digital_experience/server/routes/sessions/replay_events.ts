/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inflateSync } from 'zlib';
import type { SearchHit, SortResults } from '@elastic/elasticsearch/lib/api/types';
import type { JsonObject } from '@kbn/utility-types';
import {
  REPLAY_CHUNK_COUNT,
  REPLAY_CHUNK_INDEX,
  REPLAY_PACKED,
  REPLAY_SEGMENT_ID,
  REPLAY_SEQUENCE,
} from '../../../common/otel_data';
import {
  attributeNumber,
  attributeString,
  fieldString,
  type OtelEventFields,
} from './event_fields';

/** One record of a replay event, which is one record unless the event was split into chunks. */
export interface ReplayRecord {
  segmentId: string;
  sequence: number;
  chunkIndex: number;
  chunkCount: number;
  packed: boolean;
  body: string;
  sort: SortResults;
}

/** The record a search hit holds, or null when it lacks what places it in a recording. */
export const toRecord = (hit: SearchHit<unknown>): ReplayRecord | null => {
  const fields: OtelEventFields | undefined = hit.fields;
  const segmentId = fields ? attributeString(fields, REPLAY_SEGMENT_ID) : null;
  const sequence = fields ? attributeNumber(fields, REPLAY_SEQUENCE) : null;
  const body = fields ? fieldString(fields, 'message') : null;
  if (!fields || !hit.sort || segmentId === null || sequence === null || body === null) {
    return null;
  }
  return {
    segmentId,
    sequence,
    chunkIndex: attributeNumber(fields, REPLAY_CHUNK_INDEX) ?? 0,
    chunkCount: attributeNumber(fields, REPLAY_CHUNK_COUNT) ?? 1,
    packed: attributeString(fields, REPLAY_PACKED) === 'true',
    body,
    sort: hit.sort,
  };
};

/**
 * The records of each event, in order: an event's records are next to each other. A chunk that
 * appears twice, as it can when the same batch is delivered again, is kept once.
 */
export const groupByEvent = (records: ReplayRecord[]): ReplayRecord[][] => {
  const groups: ReplayRecord[][] = [];
  for (const record of records) {
    const group = groups[groups.length - 1];
    if (group && group[0].segmentId === record.segmentId && group[0].sequence === record.sequence) {
      if (!group.some(({ chunkIndex }) => chunkIndex === record.chunkIndex)) {
        group.push(record);
      }
    } else {
      groups.push([record]);
    }
  }
  return groups;
};

/** Whether every chunk of the event is there; a chunk that never arrived cannot be recovered. */
export const isComplete = (group: ReplayRecord[]): boolean =>
  group.length === group[0].chunkCount &&
  group.every(({ chunkIndex }, index) => chunkIndex === index);

const isRecordedEvent = (value: unknown): value is JsonObject =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'type' in value &&
  typeof value.type === 'number' &&
  'timestamp' in value &&
  typeof value.timestamp === 'number';

/**
 * Largest size of one event: of its body as stored and, for a packed event, of its JSON once
 * inflated. Replay records come from browsers that nobody authenticates, so a record can claim to
 * be packed and inflate to far more than it weighs.
 */
export const MAX_EVENT_BYTES = 16 * 1024 * 1024;

/** An event read from its records, with the size its JSON had. */
export interface ReadEvent {
  event: JsonObject;
  bytes: number;
}

/**
 * The event a group of records carries, or null when it cannot be read or is larger than
 * `MAX_EVENT_BYTES`. A packed body is what `@rrweb/packer` makes of the event: its JSON plus the
 * packer's version mark `v`, deflated, one byte per character.
 */
export const toEvent = (group: ReplayRecord[]): ReadEvent | null => {
  const storedBytes = group.reduce((total, record) => total + record.body.length, 0);
  if (storedBytes > MAX_EVENT_BYTES) {
    return null;
  }
  const body = group.map((record) => record.body).join('');
  try {
    if (!group[0].packed) {
      const parsed: unknown = JSON.parse(body);
      return isRecordedEvent(parsed) ? { event: parsed, bytes: storedBytes } : null;
    }
    const json = inflateSync(Buffer.from(body, 'latin1'), {
      maxOutputLength: MAX_EVENT_BYTES,
    }).toString('utf8');
    const parsed: unknown = JSON.parse(json);
    if (!isRecordedEvent(parsed)) {
      return null;
    }
    const { v: packerMark, ...event } = parsed;
    return { event, bytes: json.length };
  } catch {
    return null;
  }
};
