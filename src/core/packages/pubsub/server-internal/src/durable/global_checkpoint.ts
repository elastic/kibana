/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { retryTransientEsErrors } from '@kbn/core-elasticsearch-server-utils';
import type { Logger } from '@kbn/logging';
import { EVENTS_INDEX } from './events_index';

/**
 * The server answers a quiet poll after 20 seconds. The client waits 15 seconds longer, because a
 * client timeout marks the Elasticsearch node dead and moves all Kibana traffic off it.
 */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 35_000;
const STOPPED_ERROR = 'Checkpoint service stopped.';

export interface GlobalCheckpointServiceOptions {
  readonly client: ElasticsearchClient;
  readonly logger: Logger;
  /** Delay before the first retry, before jitter. */
  readonly initialDelayMs?: number;
  /** Upper bound of the delay before any retry. */
  readonly maxDelayMs?: number;
}

/**
 * The global checkpoint of the events index. One instance per node.
 * Pending calls reject once {@link GlobalCheckpointService.stop} runs.
 */
export class GlobalCheckpointService {
  /** `null` until the first read answers. */
  private current: number | null = null;
  private loading: Promise<number> | null = null;
  /** The shared long poll, always on {@link GlobalCheckpointService.current}. */
  private pending: Promise<number> | null = null;
  /** One controller per call in flight; `stop` aborts them. */
  private readonly requests = new Set<AbortController>();
  private stopped = false;

  constructor(private readonly options: GlobalCheckpointServiceOptions) {}

  /**
   * The checkpoint known to this process. The first call reads it without waiting. Later calls
   * return the stored number, which only {@link GlobalCheckpointService.waitForCheckpoint} moves.
   */
  async readCheckpoint(): Promise<number> {
    if (this.stopped) {
      throw stoppedError();
    }
    if (this.current !== null) {
      return this.current;
    }
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /**
   * Resolves at once with the stored checkpoint when it is past `seqNo`. Otherwise joins the
   * single long poll on the stored checkpoint, and resolves with its answer: higher after an
   * advance, the same or lower when it times out (about 20 seconds). Callers read, then call
   * again. A caller ahead of a stale stored checkpoint catches up in one request; a caller ahead
   * of the index itself, after a recreation, waits one poll instead of spinning.
   */
  async waitForCheckpoint(seqNo: number): Promise<number> {
    if (!Number.isSafeInteger(seqNo) || seqNo < -1) {
      throw new Error(`Checkpoint must be an integer of at least -1, got ${seqNo}.`);
    }
    await this.readCheckpoint();
    const current = this.current;
    if (this.stopped || current === null) {
      throw stoppedError();
    }
    if (seqNo < current) {
      return current;
    }
    this.pending ??= this.longPoll(current)
      .then((next) => {
        this.current = next;
        return next;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  /** Rejects pending calls at once and aborts the open request. */
  stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.requests.forEach((controller) => controller.abort());
  }

  private async load(): Promise<number> {
    const value = await this.call(`read global checkpoint of ${EVENTS_INDEX}`, (signal) =>
      this.fetchOnce(signal)
    );
    if (this.stopped) {
      throw stoppedError();
    }
    this.current ??= value;
    return this.current;
  }

  /** One long poll. A timeout answers with the current checkpoint, which may equal `seen`. */
  private async longPoll(seen: number): Promise<number> {
    const next = await this.call(`watch global checkpoint of ${EVENTS_INDEX}`, (signal) =>
      this.pollOnce(seen, signal)
    );
    if (this.stopped) {
      throw stoppedError();
    }
    return next;
  }

  /**
   * Every error retries with backoff until stop, not only transient ones. Rejecting a 400 or a
   * missing index would send every waiting drain straight back with a new request.
   */
  private call(operation: string, run: (signal: AbortSignal) => Promise<number>): Promise<number> {
    const controller = new AbortController();
    this.requests.add(controller);
    // Rejects on stop, even during a retry delay. One per call: racing a promise that outlives the
    // call would keep a handler alive for every completed call.
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(stoppedError()), { once: true });
    });
    const attempt = retryTransientEsErrors(() => run(controller.signal), {
      logger: this.options.logger,
      operation,
      maxRetries: Infinity,
      initialDelayMs: this.options.initialDelayMs,
      maxDelayMs: this.options.maxDelayMs,
      isRetryable: () => !this.stopped,
    })
      .catch((error: unknown) => {
        if (this.stopped) {
          throw stoppedError();
        }
        throw error;
      })
      .finally(() => {
        this.requests.delete(controller);
      });
    return Promise.race([attempt, aborted]);
  }

  private async fetchOnce(signal: AbortSignal): Promise<number> {
    const { global_checkpoints: checkpoints } = await this.options.client.fleet.globalCheckpoints(
      { index: EVENTS_INDEX, wait_for_advance: false },
      { signal }
    );
    return checkpointFrom(checkpoints);
  }

  private async pollOnce(seen: number, signal: AbortSignal): Promise<number> {
    const { global_checkpoints: checkpoints } = await this.options.client.fleet.globalCheckpoints(
      {
        index: EVENTS_INDEX,
        wait_for_advance: true,
        wait_for_index: true,
        checkpoints: [seen],
        timeout: LONG_POLL_TIMEOUT,
      },
      {
        signal,
        requestTimeout: LONG_POLL_REQUEST_TIMEOUT_MS,
        maxRetries: 0,
      }
    );
    return checkpointFrom(checkpoints);
  }
}

const stoppedError = (): Error => new Error(STOPPED_ERROR);

/** Below -1 means unassigned (-2), which no caller can use as a position. */
const checkpointFrom = (checkpoints: readonly number[] | undefined): number => {
  const checkpoint = checkpoints?.[0];
  if (checkpoint == null || checkpoint < -1) {
    throw new Error(`Global checkpoint of ${EVENTS_INDEX} is missing or unassigned.`);
  }
  return checkpoint;
};
