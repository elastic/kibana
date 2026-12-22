/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as EsErrors } from '@elastic/elasticsearch';
import type { Logger } from '@kbn/logging';
import { isRetryableEsClientError } from './is_retryable_es_client_error';

export interface RetryTransientEsErrorsOptions {
  /** Receives a warning before each retry. */
  readonly logger?: Logger;
  /** Names the call in log messages, e.g. `create index .kibana_foo`. */
  readonly operation?: string;
  /** Retries after the first attempt, `Infinity` for no limit. Defaults to 3. */
  readonly maxRetries?: number;
  /** Delay before the first retry, before jitter. Defaults to 1 second. */
  readonly initialDelayMs?: number;
  /** Upper bound of the delay before any retry. Defaults to 30 seconds. */
  readonly maxDelayMs?: number;
  /**
   * Decides which errors are retried, given the number of the retry it would be.
   * Defaults to the Elasticsearch client errors {@link isRetryableEsClientError} considers transient.
   */
  readonly isRetryable?: (error: Error, retry: number) => boolean;
}

/** The global timer, so callers' tests can drive the delay with fake timers. */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isTransient = (error: Error): boolean =>
  error instanceof EsErrors.ElasticsearchClientError && isRetryableEsClientError(error);

/**
 * Doubles from `initialDelayMs`, times a random factor between 1 and 2. The cap applies before
 * the factor, so delays at the cap still spread between half of `maxDelayMs` and `maxDelayMs`.
 */
export const getRetryDelayMs = (
  retry: number,
  initialDelayMs: number,
  maxDelayMs: number
): number => Math.min(initialDelayMs * 2 ** (retry - 1), maxDelayMs / 2) * (1 + Math.random());

/**
 * Runs an Elasticsearch call and retries it, with exponential backoff and jitter, while it fails
 * with an error {@link isRetryableEsClientError} considers transient. Any other error, and the
 * last transient one, is rethrown. The call must be safe to repeat.
 */
export const retryTransientEsErrors = async <T>(
  esCall: () => Promise<T>,
  {
    logger,
    operation = 'Elasticsearch operation',
    maxRetries = 3,
    initialDelayMs = 1_000,
    maxDelayMs = 30_000,
    isRetryable = isTransient,
  }: RetryTransientEsErrorsOptions = {}
): Promise<T> => {
  const limit = Number.isFinite(maxRetries) ? ` of ${maxRetries}` : '';
  // A loop rather than recursion: with `maxRetries: Infinity`, each recursive call would keep its
  // caller's promise pending, and memory would grow with every retry.
  for (let retry = 1; ; retry++) {
    try {
      return await esCall();
    } catch (error) {
      if (!(error instanceof Error) || retry > maxRetries || !isRetryable(error, retry)) {
        throw error;
      }
      logger?.warn(
        `${operation} failed with a transient Elasticsearch error, retry ${retry}${limit}: ${error.message}`
      );
      await sleep(getRetryDelayMs(retry, initialDelayMs, maxDelayMs));
    }
  }
};
