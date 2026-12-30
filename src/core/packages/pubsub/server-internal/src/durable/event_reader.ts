/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { EVENT_SCHEMA_VERSION, EVENTS_INDEX, type EventDocument } from './events_index';

export const DEFAULT_READ_PAGE_SIZE = 100;
export const MAX_READ_PAGE_SIZE = 100;

/**
 * How long a read waits for `upTo` to be visible to search, instead of 30 seconds. An `upTo` past
 * every position the index issued, after a restore or a recreated index, fails at once; this bounds
 * the wait for a position that was issued but is not visible yet.
 */
const WAIT_FOR_CHECKPOINT_TIMEOUT = '10s';

/** An event read back from the events index. */
export interface StoredEvent {
  readonly type: 'event';
  /** Position of the event in the index. Events are read in increasing order. */
  readonly seqNo: number;
  readonly id: string;
  readonly topic: string;
  readonly publisher: string;
  readonly acceptedAt: string;
  readonly serializedData: string;
}

/** A document of the topic that this node cannot read, whatever its version. */
export interface UnreadableDocument {
  readonly type: 'unreadable';
  readonly seqNo: number;
  readonly documentId: string;
  readonly reason: string;
}

/** A document written by a newer Kibana, in a shape this node does not know yet. */
export interface NewerDocument {
  readonly type: 'newer_version';
  readonly seqNo: number;
  readonly documentId: string;
  readonly schemaVersion: number;
}

/** Every document of a topic, in order: skipping one would move a consumer past it unseen. */
export type ReadDocument = StoredEvent | UnreadableDocument | NewerDocument;

export interface ReadEventsRequest {
  readonly topic: string;
  /** Returns events strictly after this position. `-1` reads from the start. */
  readonly after: number;
  /**
   * A global checkpoint the caller has seen, above `after`. Events above it may still be in flight.
   * The read fails if the index never issued it, or if it is not visible to search within a few
   * seconds.
   */
  readonly upTo: number;
  /** At most this many events. Defaults to {@link DEFAULT_READ_PAGE_SIZE}. */
  readonly size?: number;
}

/** One page of a topic's events. */
export interface EventsPage {
  readonly events: readonly ReadDocument[];
  /**
   * The `after` of the next read: `upTo` once the page reached it, the last event's position
   * otherwise. Events of other topics are skipped, so this can be past the last event.
   */
  readonly nextAfter: number;
}

const isPosition = (value: number): boolean => Number.isSafeInteger(value) && value >= -1;

const assertRequest = ({ after, upTo, size }: Required<Omit<ReadEventsRequest, 'topic'>>): void => {
  if (!Number.isInteger(size) || size < 1 || size > MAX_READ_PAGE_SIZE) {
    throw new Error(
      `Page size must be an integer between 1 and ${MAX_READ_PAGE_SIZE}, got ${size}.`
    );
  }
  if (!isPosition(after) || !isPosition(upTo)) {
    throw new Error(
      `Positions must be integers of at least -1, got after ${after} and upTo ${upTo}.`
    );
  }
  // The caller decides what an equal or a lower checkpoint means before reading.
  if (after >= upTo) {
    throw new Error(`A read needs after below upTo, got after ${after} and upTo ${upTo}.`);
  }
};

const isString = (value: string | undefined): value is string => typeof value === 'string';

/** Stored documents are checked rather than trusted: a restore or a manual write can change them. */
const toReadDocument = ({
  _id: documentId = '(no id)',
  _seq_no: seqNo,
  _source: source,
}: estypes.SearchHit<Partial<EventDocument>>): ReadDocument => {
  // Without a position, a consumer could not move past the document.
  if (seqNo == null) {
    throw new Error(`Event document "${documentId}" in ${EVENTS_INDEX} has no sequence number.`);
  }
  const unreadable = (reason: string): UnreadableDocument => ({
    type: 'unreadable',
    seqNo,
    documentId,
    reason,
  });
  if (source === undefined) {
    return unreadable('it has no source');
  }
  const {
    schema_version: schemaVersion,
    event_id: id,
    publisher,
    accepted_at: acceptedAt,
  } = source;
  if (schemaVersion === undefined || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    return unreadable(`its schema version (${schemaVersion}) is not a positive integer`);
  }
  if (schemaVersion > EVENT_SCHEMA_VERSION) {
    return { type: 'newer_version', seqNo, documentId, schemaVersion };
  }
  const { topic, data: serializedData } = source;
  if (
    !isString(id) ||
    !isString(topic) ||
    !isString(publisher) ||
    !isString(acceptedAt) ||
    !isString(serializedData)
  ) {
    return unreadable('its event id, topic, publisher, acceptance time or data is not a string');
  }
  return { type: 'event', seqNo, id, topic, publisher, acceptedAt, serializedData };
};

/** Reads one page of a topic's events in order, never past `upTo`. Elasticsearch errors are thrown. */
export const readEvents = async (
  client: ElasticsearchClient,
  { topic, after, upTo, size = DEFAULT_READ_PAGE_SIZE }: ReadEventsRequest,
  signal?: AbortSignal
): Promise<EventsPage> => {
  assertRequest({ after, upTo, size });
  // `wait_for_checkpoints` waits until every write up to `upTo` is visible to search.
  const { hits } = await client.fleet.search<Partial<EventDocument>>(
    {
      index: EVENTS_INDEX,
      wait_for_checkpoints: [upTo],
      // Not in the client's types yet.
      querystring: { wait_for_checkpoints_timeout: WAIT_FOR_CHECKPOINT_TIMEOUT },
      allow_partial_search_results: false,
      query: {
        bool: {
          filter: [{ term: { topic } }, { range: { _seq_no: { gt: after, lte: upTo } } }],
        },
      },
      sort: [{ _seq_no: 'asc' }],
      size,
      seq_no_primary_term: true,
      track_total_hits: false,
    },
    { signal }
  );
  const events = hits.hits.map(toReadDocument);
  // A partial page has every event of the topic up to `upTo`; a full one may stop before it.
  const nextAfter = events.length < size ? upTo : events[events.length - 1].seqNo;
  return { events, nextAfter };
};
