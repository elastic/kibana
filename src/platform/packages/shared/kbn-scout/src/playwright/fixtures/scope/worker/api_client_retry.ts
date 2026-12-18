/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { test } from '@playwright/test';
import type supertest from 'supertest';
import { INFRA_RETRY_ANNOTATION } from '@kbn/scout-info';
import type { ScoutLogger } from '../../../../common/services';

/**
 * The only connection error this module resends.
 *
 * `ECONNREFUSED` is raised while opening the socket, so no bytes ever reached Kibana and even
 * a non-idempotent request cannot have been applied. `ECONNRESET`, `EPIPE` and `ETIMEDOUT`
 * carry no such guarantee: the request may well have been delivered and acted on, so resending
 * one could duplicate a write. They are deliberately not retried.
 */
const CONNECTION_REFUSED_CODE = 'ECONNREFUSED';

/**
 * supertest turns a connect-time system error into a plain `Error` whose message is
 * `'<code>: <description>'`, dropping `code` and `syscall` (see `assert()` in
 * `supertest/lib/test.js`). Matching that exact message is the only way left to recognise it,
 * and it stays precise: supertest builds this string only when `syscall === 'connect'` and no
 * response arrived, which is the case this module is allowed to resend.
 */
const SUPERTEST_CONNECTION_REFUSED_MESSAGE = `${CONNECTION_REFUSED_CODE}: Connection refused`;

export const DEFAULT_CONNECTION_RETRIES = 2;

/** Capped exponential backoff, so a short blip costs about a second and a longer one gives up. */
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 5000;

/**
 * How many times a refused connection is resent. `SCOUT_API_CONNECTION_RETRIES` overrides it,
 * and `0` turns the retry off. Read per call so tests and a single config can change it.
 */
export const resolveConnectionRetries = (): number => {
  const override = process.env.SCOUT_API_CONNECTION_RETRIES;
  if (override === undefined || override.trim().length === 0) {
    return DEFAULT_CONNECTION_RETRIES;
  }
  const parsed = Number(override);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(
      `SCOUT_API_CONNECTION_RETRIES must be a non-negative integer, got '${override}'`
    );
  }
  return parsed;
};

/**
 * Backoff before the next attempt, spread by up to +/-25% so that workers which were refused
 * at the same moment do not all come back at the same moment.
 */
export const connectionRetryDelayMs = (attempt: number, random: () => number = Math.random) => {
  const base = Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);
  return Math.round(base * (0.75 + random() * 0.5));
};

/** True for a connection refused while opening the socket, however supertest reshaped it. */
export const isConnectionRefused = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  const { code, syscall } = error as NodeJS.ErrnoException;
  if (code === CONNECTION_REFUSED_CODE) {
    // An unwrapped system error: only trust it when it failed at connect time.
    return syscall === undefined || syscall === 'connect';
  }
  return error.message === SUPERTEST_CONNECTION_REFUSED_MESSAGE;
};

/**
 * Records a recovered blip on the running test, so a green run still shows that Cloud refused
 * a connection. Outside a test (a worker fixture setting itself up) there is nothing to
 * annotate, and `test.info()` throws, so the annotation is skipped.
 */
const annotateRecoveredBlip = (description: string): void => {
  try {
    test.info().annotations.push({ type: INFRA_RETRY_ANNOTATION, description });
  } catch {
    // not inside a test
  }
};

/**
 * Set once a request has used up every attempt, which means the host is not blipping but
 * unreachable: a crashed Kibana locally, or a Cloud outage that outlasts the budget. While it
 * is set, later requests fail on their first refusal rather than each paying the backoff, so a
 * dead host still fails fast. Any response at all clears it, so a later blip is retried again.
 *
 * Playwright gives each worker its own process, so this is per worker.
 */
let hostUnreachable = false;

/** Clears the fast-fail latch. Exported for the unit tests. */
export const resetConnectionRetryState = (): void => {
  hostUnreachable = false;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export interface ConnectionRetryOptions {
  /** Builds a fresh request: a supertest `Test` runs once, so every attempt needs a new one. */
  buildRequest: () => supertest.Test;
  /** `GET api/status` and the like, for the warning and the annotation. */
  describeRequest: string;
  log: ScoutLogger;
  signal?: AbortSignal;
  /** Injected by the unit tests to keep them instant. */
  delay?: (ms: number) => Promise<void>;
  retries?: number;
}

/**
 * Sends a request, resending it when Kibana refused the connection.
 *
 * In the serverless Scout pipeline these refusals come in bursts of a few seconds from a layer
 * in front of several projects at once, while every other request in the same job succeeds, so
 * one or two quick resends turn the job green without masking anything: a Cloud outage that
 * lasts outlives the budget and the test still fails.
 */
export const sendWithConnectionRetry = async ({
  buildRequest,
  describeRequest,
  log,
  signal,
  delay = sleep,
  retries = resolveConnectionRetries(),
}: ConnectionRetryOptions): Promise<supertest.Response> => {
  for (let attempt = 0; ; attempt++) {
    const request = buildRequest();
    const abort = () => {
      try {
        request.abort();
      } catch {
        // Swallow — the abort rejection propagates via the awaited request
      }
    };

    if (signal) {
      if (signal.aborted) {
        abort();
      } else {
        signal.addEventListener('abort', abort, { once: true });
      }
    }

    try {
      const response = await request;
      hostUnreachable = false;
      if (attempt > 0) {
        const description = `${describeRequest} was refused by the host and succeeded on attempt ${
          attempt + 1
        }`;
        log.warning(`[apiClient] ${description}`);
        annotateRecoveredBlip(description);
      }
      return response;
    } catch (error) {
      const refused = isConnectionRefused(error);
      const outOfAttempts = attempt >= retries;
      if (refused && outOfAttempts) {
        hostUnreachable = true;
      }
      if (!refused || hostUnreachable || outOfAttempts || signal?.aborted) {
        throw error;
      }
      const delayMs = connectionRetryDelayMs(attempt);
      log.warning(
        `[apiClient] ${describeRequest} was refused by the host, retrying in ${delayMs}ms (attempt ${
          attempt + 2
        } of ${retries + 1})`
      );
      await delay(delayMs);
      if (signal?.aborted) {
        throw error;
      }
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }
};
