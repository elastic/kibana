/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RetryPolicy } from './types';

/** Short budget for Elasticsearch calls a request or a task run waits on: about 1s on average. */
export const REQUEST_RETRY_POLICY: RetryPolicy = {
  baseDelayMs: 250,
  maxBackoffTimeMs: 1_000,
  maxRetries: 3,
};

/**
 * Budget for resource initialization at startup, which runs in the background: about 2 minutes on
 * average and 4 at most. Full jitter has no minimum wait, so the number of retries is what keeps a
 * short total unlikely: the total is under 67s in about 1 of 100 runs.
 */
export const STARTUP_RETRY_POLICY: RetryPolicy = {
  baseDelayMs: 1_000,
  maxBackoffTimeMs: 30_000,
  maxRetries: 12,
};
