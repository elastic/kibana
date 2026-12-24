/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { createDeliver, type DeliverParams } from '../delivery/deliver';
import { createDeliverDocument, type DeliverDocument } from './deliver_document';
import { readEvents, type EventsPage, type ReadEventsRequest } from './event_reader';
import { EVENTS_INDEX } from './events_index';

/** The server answers a quiet poll after 20 seconds. The client waits 15 seconds longer, because a
 * client timeout marks the Elasticsearch node dead and moves all Kibana traffic off it. */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 35_000;

/** Any Elasticsearch error: the machine backs off and tries again, whatever the cause. */
export interface RetryableFailure {
  readonly type: 'retryable_failure';
  readonly message: string;
}

export type ReadCheckpointResult =
  | { readonly type: 'checkpoint'; readonly checkpoint: number }
  | RetryableFailure;

export type WaitForChangeResult =
  /** Differs from the caller's position: higher, or lower after a restored or recreated index. */
  | { readonly type: 'changed'; readonly checkpoint: number }
  /** Still the caller's position when the long poll timed out. */
  | { readonly type: 'unchanged' }
  | RetryableFailure;

export type ReadEventsResult = ({ readonly type: 'events' } & EventsPage) | RetryableFailure;

/** The node's operations on the events index, shared by every consumer on the node. */
export interface EventsIO {
  /** Reads the global checkpoint of the events index without waiting. */
  readCheckpoint(): Promise<ReadCheckpointResult>;
  /**
   * The checkpoint every consumer of the node starts at: the first one this read returns. A
   * failure is not kept, so the next call reads again.
   */
  readStartCheckpoint(): Promise<ReadCheckpointResult>;
  /**
   * Waits for the global checkpoint to differ from `after`, for about 20 seconds. Every caller on
   * the node shares one request, and a caller behind the last checkpoint seen gets it at once.
   */
  waitForCheckpointChange(after: number): Promise<WaitForChangeResult>;
  readEvents(request: ReadEventsRequest): Promise<ReadEventsResult>;
}

/** The operations of one consumer's machine. */
export interface ConsumerIO extends EventsIO {
  readonly deliver: DeliverDocument;
}

export interface CreateIOParams {
  readonly client: ElasticsearchClient;
  /** Aborted when Kibana stops: in-flight requests are cancelled and their callers rejected. */
  readonly signal: AbortSignal;
}

/** Create once per node, so the node keeps a single long poll whatever its number of consumers. */
export const createIO = ({ client, signal }: CreateIOParams): EventsIO => {
  /** The answer of the newest request on this node that answered, checkpoint or failure. */
  let latest: ReadCheckpointResult | undefined;
  /** Requests are numbered as they start, so a slow answer cannot replace a newer one. */
  let requestsStarted = 0;
  let latestRequest = 0;
  let sharedPoll: Promise<ReadCheckpointResult> | undefined;
  let start: Promise<ReadCheckpointResult> | undefined;

  const settle = <T>(request: Promise<T>): Promise<T | RetryableFailure> =>
    request.catch((error: Error) => {
      // A stop is not a failure; a bug reaches the machine as a failed action instead.
      if (signal.aborted || !(error instanceof esErrors.ElasticsearchClientError)) {
        throw error;
      }
      return { type: 'retryable_failure', message: error.message };
    });

  /**
   * A request answered after a newer one returns the newer answer: the checkpoint only moves back
   * when the index does, never because a response was slow.
   */
  const requestCheckpoint = async (
    send: () => Promise<ReadCheckpointResult>
  ): Promise<ReadCheckpointResult> => {
    requestsStarted += 1;
    const number = requestsStarted;
    const result = await settle(send());
    if (number < latestRequest && latest !== undefined) {
      return latest;
    }
    latestRequest = number;
    latest = result;
    return result;
  };

  const latestCheckpoint = (): number | undefined =>
    latest?.type === 'checkpoint' ? latest.checkpoint : undefined;

  const readCheckpoint = (): Promise<ReadCheckpointResult> =>
    requestCheckpoint(() => fetchCheckpoint(client, signal));

  const readStartCheckpoint = (): Promise<ReadCheckpointResult> => {
    const forget = () => {
      start = undefined;
    };
    start ??= readCheckpoint().then(
      (result) => {
        if (result.type !== 'checkpoint') {
          forget();
        }
        return result;
      },
      (error: Error) => {
        forget();
        throw error;
      }
    );
    return start;
  };

  /** Polls on the last checkpoint seen, or reads at once when there is none. */
  const poll = (): Promise<ReadCheckpointResult> => {
    const seen = latestCheckpoint();
    const result = requestCheckpoint(() =>
      seen === undefined ? fetchCheckpoint(client, signal) : pollCheckpoint(client, seen, signal)
    );
    const forget = () => {
      if (sharedPoll === result) {
        sharedPoll = undefined;
      }
    };
    result.then(forget, forget);
    return result;
  };

  const waitForCheckpointChange = async (after: number): Promise<WaitForChangeResult> => {
    const seen = latestCheckpoint();
    if (seen !== undefined && seen > after) {
      return { type: 'changed', checkpoint: seen };
    }
    sharedPoll ??= poll();
    const result = await sharedPoll;
    if (result.type !== 'checkpoint') {
      return result;
    }
    return result.checkpoint === after
      ? { type: 'unchanged' }
      : { type: 'changed', checkpoint: result.checkpoint };
  };

  return {
    readCheckpoint,
    readStartCheckpoint,
    waitForCheckpointChange,
    readEvents: (request) =>
      settle(readEvents(client, request, signal).then((page) => ({ type: 'events', ...page }))),
  };
};

/** Adds the consumer's handler to the node's operations. */
export const createConsumerIO = (io: EventsIO, params: DeliverParams): ConsumerIO => ({
  ...io,
  deliver: createDeliverDocument(createDeliver(params)),
});

const fetchCheckpoint = async (
  client: ElasticsearchClient,
  signal: AbortSignal
): Promise<ReadCheckpointResult> => {
  const { global_checkpoints: checkpoints } = await client.fleet.globalCheckpoints(
    { index: EVENTS_INDEX, wait_for_advance: false },
    { signal }
  );
  return checkpointFrom(checkpoints);
};

/** A timeout answers with the current checkpoint, which may equal `seen`. */
const pollCheckpoint = async (
  client: ElasticsearchClient,
  seen: number,
  signal: AbortSignal
): Promise<ReadCheckpointResult> => {
  const { global_checkpoints: checkpoints } = await client.fleet.globalCheckpoints(
    {
      index: EVENTS_INDEX,
      wait_for_advance: true,
      checkpoints: [seen],
      timeout: LONG_POLL_TIMEOUT,
    },
    { signal, requestTimeout: LONG_POLL_REQUEST_TIMEOUT_MS, maxRetries: 0 }
  );
  return checkpointFrom(checkpoints);
};

/** Below -1 means unassigned (-2), which no caller can use as a position. */
const checkpointFrom = (checkpoints: readonly number[] | undefined): ReadCheckpointResult => {
  const checkpoint = checkpoints?.[0];
  if (checkpoint == null || checkpoint < -1) {
    return {
      type: 'retryable_failure',
      message: `Global checkpoint of ${EVENTS_INDEX} is missing or unassigned.`,
    };
  }
  return { type: 'checkpoint', checkpoint };
};
