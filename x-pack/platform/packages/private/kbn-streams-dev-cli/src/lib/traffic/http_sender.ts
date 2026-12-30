/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import { setTimeout as sleep } from 'timers/promises';

/**
 * Statuses an exporter retries, per the OTLP/HTTP specification; Prometheus and Elasticsearch
 * clients do the same. The ingest collector also answers 503 while its source registry is
 * still loading.
 */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const MAX_ATTEMPTS = 5;
const INITIAL_BACKOFF_MS = 500;
const REQUEST_TIMEOUT_MS = 15_000;
/** Reported when no answer came back at all: connection refused, timeout. */
export const NO_RESPONSE_STATUS = 0;

/** A request to one of a source's endpoints, in whatever format that endpoint takes. */
export interface IngestRequest {
  url: string;
  body: string | Uint8Array<ArrayBuffer>;
  /** Content type and encoding of the body. */
  headers: Record<string, string>;
}

export interface IngestAuth {
  apiKey: string;
  /**
   * The project the request is for. On ECP the ingress proxy sets this header after
   * resolving the project from the hostname; with no proxy locally, the client sets it.
   */
  projectId: string;
  signal?: AbortSignal;
  /** How often to try in all; fewer than a shipper's five when the caller has its own retry. */
  attempts?: number;
}

export interface IngestResponse {
  /** HTTP status of the last attempt, or `NO_RESPONSE_STATUS`. */
  status: number;
  /** The response body, which each format reports partial failures in differently. */
  body: string;
  /** Why the request failed, as the collector or the network put it. */
  error?: string;
}

/** Whether the collector took the request: 200 for OTLP and bulk, 204 for remote write. */
export const isAccepted = (status: number): boolean => status >= 200 && status < 300;

/** How long the collector asks to wait, falling back to exponential backoff. */
const getRetryDelayMs = (response: Response | undefined, attempt: number): number => {
  const retryAfterSeconds = Number(response?.headers.get('retry-after'));
  return Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
    ? retryAfterSeconds * 1000
    : INITIAL_BACKOFF_MS * 2 ** (attempt - 1);
};

/**
 * `fetch` reports "fetch failed" and keeps the reason in `cause`: a system error with a
 * code, or several of them (one per address tried) in an AggregateError.
 */
const describeNetworkError = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const { cause } = error;
  const [reason] = cause instanceof AggregateError ? cause.errors : [cause];
  if (reason instanceof Error) {
    return (reason as NodeJS.ErrnoException).code ?? reason.message;
  }
  return error.message;
};

/** The collector's explanation of a refusal: a JSON `message`, or the body as it is. */
const describeRefusal = (body: string): string => {
  try {
    const { message } = JSON.parse(body) as { message?: string };
    return message ?? body.trim();
  } catch {
    return body.trim();
  }
};

/**
 * Posts one request to the ingest collector, authenticated the way a shipper is, and
 * retries what a shipper would retry.
 */
export const postToIngest = async (
  { url, body, headers }: IngestRequest,
  { apiKey, projectId, signal, attempts = MAX_ATTEMPTS }: IngestAuth
): Promise<IngestResponse> => {
  let result: IngestResponse = { status: NO_RESPONSE_STATUS, body: '' };

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response: Response | undefined;
    try {
      const deadline = timeoutSignal(REQUEST_TIMEOUT_MS);
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            ...headers,
            authorization: `ApiKey ${apiKey}`,
            'x-elastic-project-id': projectId,
          },
          body,
          signal: AbortSignal.any([deadline, ...(signal ? [signal] : [])]),
        });
        const text = await response.text();
        result = {
          status: response.status,
          body: text,
          ...(response.ok ? {} : { error: describeRefusal(text) }),
        };
      } finally {
        deadline.dispose();
      }
    } catch (error) {
      result = { status: NO_RESPONSE_STATUS, body: '', error: describeNetworkError(error) };
    }

    const isRetryable =
      result.status === NO_RESPONSE_STATUS || RETRYABLE_STATUSES.has(result.status);
    if (!isRetryable || attempt === attempts || signal?.aborted) {
      break;
    }
    try {
      await sleep(getRetryDelayMs(response, attempt), undefined, { signal });
    } catch {
      break;
    }
  }

  return result;
};
