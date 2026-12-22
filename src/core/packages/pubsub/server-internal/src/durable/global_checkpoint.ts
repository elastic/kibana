/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as EsErrors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import {
  isRetryableEsClientError,
  retryTransientEsErrors,
} from '@kbn/core-elasticsearch-server-utils';
import type { Logger } from '@kbn/logging';
import { EVENTS_INDEX } from './events_index';

/** The server answers before the client's 30 second request timeout, so a quiet index is not an error. */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 30_000;
const STOPPED_ERROR = 'Checkpoint service stopped.';

export interface GlobalCheckpointServiceOptions {
  readonly client: ElasticsearchClient;
  readonly logger: Logger;
  /** Delay before the first retry of a transient error, before jitter. */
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
  /** The shared long poll. Present only while at least one caller is caught up. */
  private pending: Promise<number> | null = null;
  private request: AbortController | undefined;
  private stopped = false;

  constructor(private readonly options: GlobalCheckpointServiceOptions) {}

  /**
   * The latest checkpoint known to this process. The first call reads it without waiting.
   * Later calls return the stored number.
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
   * Resolves with the checkpoint once it differs from `seqNo`, or with `seqNo` itself when the
   * long poll times out (about 20 seconds) on a quiet index. Callers read, then call again.
   * A stored checkpoint that already differs, whether it is ahead or behind, is returned without
   * a request. Otherwise the call joins the single long poll shared by every caught-up caller.
   */
  async waitForCheckpoint(seqNo: number): Promise<number> {
    if (!Number.isSafeInteger(seqNo) || seqNo < -1) {
      throw new Error(`Checkpoint must be an integer of at least -1, got ${seqNo}.`);
    }
    const current = await this.readCheckpoint();
    if (this.stopped) {
      throw stoppedError();
    }
    // A caller ahead of the stored checkpoint is told where the index actually is. Waiting until
    // the global checkpoint passed that higher number would hang after the index was recreated.
    if (seqNo !== current) {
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

  /** Rejects pending calls and aborts the open request. */
  stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.request?.abort();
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

  /** Transient Elasticsearch errors retry without a limit. The watch does not give up. */
  private call(operation: string, run: (signal: AbortSignal) => Promise<number>): Promise<number> {
    const controller = new AbortController();
    this.request = controller;
    return retryTransientEsErrors(() => run(controller.signal), {
      logger: this.options.logger,
      operation,
      maxRetries: Infinity,
      initialDelayMs: this.options.initialDelayMs,
      maxDelayMs: this.options.maxDelayMs,
      isRetryable: (error) =>
        !this.stopped &&
        (isMissingCheckpoint(error) ||
          (error instanceof EsErrors.ElasticsearchClientError && isRetryableEsClientError(error))),
    }).catch((error: unknown) => {
      if (this.stopped) {
        throw stoppedError();
      }
      throw error;
    });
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
        checkpoints: [seen],
        timeout: LONG_POLL_TIMEOUT,
      },
      {
        signal,
        requestTimeout: LONG_POLL_REQUEST_TIMEOUT_MS,
        retryOnTimeout: false,
        maxRetries: 0,
      }
    );
    return checkpointFrom(checkpoints);
  }
}

const MISSING_CHECKPOINT = 'missing_checkpoint';

const missingCheckpoint = (): Error => {
  const error = new Error(`Global checkpoint of ${EVENTS_INDEX} is missing.`);
  error.name = MISSING_CHECKPOINT;
  return error;
};

const isMissingCheckpoint = (error: Error): boolean => error.name === MISSING_CHECKPOINT;

const stoppedError = (): Error => new Error(STOPPED_ERROR);

const checkpointFrom = (checkpoints: readonly number[] | undefined): number => {
  const checkpoint = checkpoints?.[0];
  if (checkpoint == null) {
    throw missingCheckpoint();
  }
  return checkpoint;
};
