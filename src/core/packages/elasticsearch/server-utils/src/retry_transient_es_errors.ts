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
  readonly logger: Logger;
  /** Names the call in log messages, e.g. `create index .kibana_foo`. */
  readonly operation: string;
  /** Retries after the first attempt. Defaults to 3. */
  readonly maxRetries?: number;
  /** Upper bound of the delay before the first retry. Defaults to 1 second. */
  readonly initialDelayMs?: number;
  /** Upper bound of the delay before any retry. Defaults to 30 seconds. */
  readonly maxDelayMs?: number;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const isTransient = (error: Error): boolean =>
  error instanceof EsErrors.ElasticsearchClientError && isRetryableEsClientError(error);

/**
 * Runs an Elasticsearch call and retries it, with exponential backoff and jitter, while it fails
 * with an error {@link isRetryableEsClientError} considers transient. Any other error, and the
 * last transient one, is rethrown. The call must be safe to repeat.
 */
export const retryTransientEsErrors = async <T>(
  esCall: () => Promise<T>,
  {
    logger,
    operation,
    maxRetries = 3,
    initialDelayMs = 1_000,
    maxDelayMs = 30_000,
  }: RetryTransientEsErrorsOptions
): Promise<T> => {
  for (let retry = 0; ; retry++) {
    try {
      return await esCall();
    } catch (error) {
      if (retry >= maxRetries || !isTransient(error)) {
        throw error;
      }
      // Half fixed, half random, so the nodes of a starting cluster do not retry in lockstep.
      const ceilingMs = Math.min(initialDelayMs * 2 ** retry, maxDelayMs);
      const delayMs = Math.round(ceilingMs / 2 + (Math.random() * ceilingMs) / 2);
      logger.warn(
        `${operation} failed with a transient Elasticsearch error, retry ${
          retry + 1
        } of ${maxRetries} in ${delayMs}ms: ${error.message}`
      );
      await delay(delayMs);
    }
  }
};
