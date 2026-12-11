/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { errors as EsErrors } from '@elastic/elasticsearch';
import type { Logger } from '@kbn/logging';
import { retryTransientEsErrors as retryWithBackoff } from '@kbn/core-elasticsearch-server-utils';

const MAX_ATTEMPTS = 5;

const retryResponseStatuses = [
  503, // ServiceUnavailable
  408, // RequestTimeout
  410, // Gone
];

const retryMessages = ['no_shard_available_action_exception'];

interface RetryOptions {
  logger?: Logger;
  /**
   * Upper bound on retries, for a caller that is itself on a retry loop or has less time than the
   * default backoff takes. Defaults to `MAX_ATTEMPTS`; `0` disables retrying.
   */
  maxAttempts?: number;
  additionalResponseStatuses?: number[];
  additionalRetryMessages?: string[];
}

const isRetryableError = (
  e: Error,
  additionalResponseStatuses: number[] = [],
  additionalRetryMessages: string[] = []
) =>
  [...retryMessages, ...additionalRetryMessages].some((msg) => e.message.includes(msg)) ||
  e instanceof EsErrors.NoLivingConnectionsError ||
  e instanceof EsErrors.ConnectionError ||
  e instanceof EsErrors.TimeoutError ||
  (e instanceof EsErrors.ResponseError &&
    [...retryResponseStatuses, ...additionalResponseStatuses].includes(e.statusCode ?? 0));

/**
 * Retries any transient network or configuration issues encountered from Elasticsearch with an exponential backoff.
 * Delays are jittered: each wait falls between the backoff and twice that.
 * Should only be used to wrap operations that are idempotent and can be safely executed more than once.
 */
export const retryTransientEsErrors = <T>(
  esCall: () => Promise<T>,
  {
    logger,
    maxAttempts = MAX_ATTEMPTS,
    additionalResponseStatuses = [],
    additionalRetryMessages = [],
  }: RetryOptions = {}
): Promise<T> =>
  retryWithBackoff(esCall, {
    logger,
    maxRetries: maxAttempts,
    initialDelayMs: 2_000,
    maxDelayMs: 64_000,
    isRetryable: (error) =>
      isRetryableError(error, additionalResponseStatuses, additionalRetryMessages),
  });
