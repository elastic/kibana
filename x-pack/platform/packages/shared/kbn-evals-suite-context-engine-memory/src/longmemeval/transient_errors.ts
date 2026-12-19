/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A failure the run expects to pass on another try, such as events that took too long to show. */
export class TransientRunError extends Error {}

interface ErrorLike {
  status?: number;
  statusCode?: number;
  code?: string;
  response?: { status?: number };
  meta?: { statusCode?: number };
  cause?: ErrorLike;
}

const TRANSIENT_STATUSES = new Set([408, 429]);
const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const statusOf = (error: ErrorLike): number | undefined =>
  error.status ?? error.statusCode ?? error.response?.status ?? error.meta?.statusCode;

/**
 * Whether an error is worth another try: a server error (5xx), a timeout or rate limit, or a
 * dropped connection. A 4xx that is not one of those is the request's fault, so asking again
 * would only spend the retry budget.
 */
export const isTransientError = (error: unknown): boolean => {
  if (error instanceof TransientRunError) {
    return true;
  }
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { code, cause } = error as ErrorLike;
  const status = statusOf(error as ErrorLike);
  if (status !== undefined && (status >= 500 || TRANSIENT_STATUSES.has(status))) {
    return true;
  }
  return (code !== undefined && TRANSIENT_CODES.has(code)) || isTransientError(cause);
};
