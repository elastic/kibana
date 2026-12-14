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
import { retryTransientEsErrors } from '@kbn/core-elasticsearch-server-utils';

const retryResponseStatuses = [
  401, // AuthorizationException
  403, // AuthenticationException
  408, // RequestTimeout
  410, // Gone
  429, // TooManyRequests -> ES circuit breaker
  503, // ServiceUnavailable
  504, // GatewayTimeout
];

const boundedRetryAttempts = 3;
const minTimeoutMs = 1_000;
const maxRetryDelayMs = 64_000;

function isRetryableEsClientError(e: Error): boolean {
  if (
    e instanceof EsErrors.NoLivingConnectionsError ||
    e instanceof EsErrors.ConnectionError ||
    e instanceof EsErrors.TimeoutError ||
    (e instanceof EsErrors.ResponseError && retryResponseStatuses.includes(e?.statusCode!))
  ) {
    return true;
  }
  return false;
}

function getExponentialDelayMs(attempt: number) {
  return Math.min(1_000 * Math.pow(2, attempt), maxRetryDelayMs);
}

interface RequestParamsMeta {
  request?: {
    params?: {
      method?: string;
      path?: string;
    };
  };
  meta?: {
    request?: {
      params?: {
        method?: string;
        path?: string;
      };
    };
  };
}

function getRequestDescription(error: EsErrors.ResponseError) {
  const meta = error.meta?.meta as RequestParamsMeta | undefined;
  const params = meta?.request?.params ?? meta?.meta?.request?.params;
  const method = params?.method;
  const path = params?.path?.split('?')[0];

  if (method && path) {
    return `${method} ${path}`;
  }

  return 'Elasticsearch';
}

export interface RetryEsOptions {
  logger?: Logger;
  dataStreamName?: string;
  /** Allows bounded retries for caller-identified response validation errors. */
  retryOnError?: (error: Error) => boolean;
}

const isTooManyRequests = (error: Error): error is EsErrors.ResponseError =>
  error instanceof EsErrors.ResponseError && error.statusCode === 429;

const warnRetryingTooManyRequests = (
  error: EsErrors.ResponseError,
  retry: number,
  { logger, dataStreamName }: RetryEsOptions
) => {
  const retryDelay = getExponentialDelayMs(retry - 1);
  const dataStream = dataStreamName ? ` for data stream [${dataStreamName}]` : '';
  const errorType = error.body?.error?.type ?? error.name;

  logger?.warn(
    `${getRequestDescription(
      error
    )} call failed with retryable error ${errorType}${dataStream}. This operation will be retried indefinitely because this is a transient ES state. Retrying attempt ${retry} in at least ${
      retryDelay / 1_000
    } seconds.`
  );
};

export function retryEs<R>(fn: () => Promise<R>, options: RetryEsOptions = {}) {
  let retryOnErrorAttempts = 0;
  let retryableEsErrorAttempts = 0;

  return retryTransientEsErrors(fn, {
    maxRetries: Infinity,
    initialDelayMs: minTimeoutMs,
    maxDelayMs: maxRetryDelayMs,
    isRetryable: (error, retry) => {
      const isRetryableEsError = isRetryableEsClientError(error);
      const shouldRetryOnError = !isRetryableEsError && (options.retryOnError?.(error) ?? false);
      if (!isRetryableEsError && !shouldRetryOnError) {
        return false;
      }

      if (isTooManyRequests(error)) {
        warnRetryingTooManyRequests(error, retry, options);
        return true;
      }

      if (shouldRetryOnError) {
        retryOnErrorAttempts++;
        return retryOnErrorAttempts <= boundedRetryAttempts;
      }

      retryableEsErrorAttempts++;
      return retryableEsErrorAttempts <= boundedRetryAttempts;
    },
  });
}
