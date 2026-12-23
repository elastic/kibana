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
import { toExpectedFailure, type Action, type ExpectedFailure } from './action';
import { EVENTS_INDEX, type EventDocument } from './events_index';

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
  /** Position of the event in the index. Events are read in increasing order. */
  readonly seqNo: number;
  readonly id: string;
  readonly topic: string;
  readonly publisher: string;
  readonly acceptedAt: string;
  readonly serializedData: string;
}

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

export type ReadEventsResult =
  | {
      readonly type: 'events';
      readonly events: readonly StoredEvent[];
      /**
       * The `after` of the next read: `upTo` once the page reached it, the last event's position
       * otherwise. Events of other topics are skipped, so this can be past the last event.
       */
      readonly nextAfter: number;
    }
  | ExpectedFailure;

/** Reads the events of a topic in order, never past a global checkpoint. */
export interface EventReader {
  read(request: ReadEventsRequest): Action<ReadEventsResult>;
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

const toStoredEvent = ({
  _id: id,
  _seq_no: seqNo,
  _source: source,
}: estypes.SearchHit<EventDocument>): StoredEvent => {
  // Skipping the hit would let a consumer move past an event it never saw.
  if (source === undefined || seqNo == null) {
    throw new Error(`Event document "${id}" in ${EVENTS_INDEX} has no source or sequence number.`);
  }
  return {
    seqNo,
    id: source.event_id,
    topic: source.topic,
    publisher: source.publisher,
    acceptedAt: source.accepted_at,
    serializedData: source.data,
  };
};

export const createEventReader = (client: ElasticsearchClient): EventReader => {
  const read =
    ({
      topic,
      after,
      upTo,
      size = DEFAULT_READ_PAGE_SIZE,
    }: ReadEventsRequest): Action<ReadEventsResult> =>
    async (signal) => {
      assertRequest({ after, upTo, size });
      try {
        // `wait_for_checkpoints` waits until every write up to `upTo` is visible to search.
        const { hits } = await client.fleet.search<EventDocument>(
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
        const events = hits.hits.map(toStoredEvent);
        // A partial page has every event of the topic up to `upTo`; a full one may stop before it.
        const nextAfter = events.length < size ? upTo : events[events.length - 1].seqNo;
        return { type: 'events', events, nextAfter };
      } catch (error) {
        return toExpectedFailure(error);
      }
    };

  return { read };
};
