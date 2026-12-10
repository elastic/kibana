/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { EVENTS_INDEX, type EventDocument } from './events_index';

export const DEFAULT_READ_PAGE_SIZE = 100;
export const MAX_READ_PAGE_SIZE = 1_000;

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
  /** A global checkpoint the caller has seen. Events above it may still be in flight. */
  readonly upTo: number;
  /** At most this many events. Defaults to {@link DEFAULT_READ_PAGE_SIZE}. */
  readonly size?: number;
}

export type ReadEventsResult =
  | { readonly type: 'events'; readonly events: readonly StoredEvent[] }
  /**
   * The position is past the checkpoint. A new primary may not have caught up yet, or the index
   * was recreated or restored from an older snapshot: no event is read until the caller decides.
   */
  | {
      readonly type: 'position_ahead_of_checkpoint';
      readonly position: number;
      readonly checkpoint: number;
    };

/** Reads the events of a topic in order, never past a global checkpoint. */
export interface EventReader {
  read(request: ReadEventsRequest): Promise<ReadEventsResult>;
}

const isPosition = (value: number): boolean => Number.isSafeInteger(value) && value >= -1;

const assertRequest = ({ after, upTo, size }: Required<ReadEventsRequest>): void => {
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
};

export const createEventReader = (client: ElasticsearchClient): EventReader => {
  const read = async ({
    topic,
    after,
    upTo,
    size = DEFAULT_READ_PAGE_SIZE,
  }: ReadEventsRequest): Promise<ReadEventsResult> => {
    assertRequest({ topic, after, upTo, size });
    if (after > upTo) {
      return { type: 'position_ahead_of_checkpoint', position: after, checkpoint: upTo };
    }
    if (after === upTo) {
      return { type: 'events', events: [] };
    }

    // `wait_for_checkpoints` waits until every write up to `upTo` is visible to search.
    const { hits } = await client.fleet.search<EventDocument>({
      index: EVENTS_INDEX,
      wait_for_checkpoints: [upTo],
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
    });

    const events = hits.hits.map(({ _id: id, _seq_no: seqNo, _source: source }): StoredEvent => {
      // Skipping the hit would let a consumer move past an event it never saw.
      if (source === undefined || seqNo === undefined || seqNo === null) {
        throw new Error(
          `Event document "${id}" in ${EVENTS_INDEX} has no source or sequence number.`
        );
      }
      return {
        seqNo,
        id: source.event_id,
        topic: source.topic,
        publisher: source.publisher,
        acceptedAt: source.accepted_at,
        serializedData: source.data,
      };
    });
    return { type: 'events', events };
  };

  return { read };
};
