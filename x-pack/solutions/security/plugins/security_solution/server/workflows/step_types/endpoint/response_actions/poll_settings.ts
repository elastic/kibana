/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PollCeilings, PollPolicy } from '@kbn/workflows-extensions/server';
import type { ResponseActionStepKind } from '../../../../../common/workflows/step_types/endpoint/response_actions/constants';

/** Poll policy shared by all response action steps. */
export const RESPONSE_ACTION_STEP_POLL_POLICY: Readonly<
  Extract<PollPolicy, { strategy: 'exponential' }>
> = {
  strategy: 'exponential',
  initialMs: 5_000,
  maxMs: 30_000,
  jitter: true,
};

/**
 * Ceilings per step kind. `maxAttempts` must cover the kind's max `wait_timeout` at the shortest possible
 * poll interval: jitter picks a delay in `[computed/2, computed]`, so once backoff reaches `maxMs` the
 * gap can be as short as 15s. Steps also poll every `initialMs` or less in the last `maxMs` before their
 * deadline. Going over the ceiling fails the step after the action exists, so keep a wide margin.
 */
export const RESPONSE_ACTION_STEP_POLL_CEILINGS: Readonly<
  Record<ResponseActionStepKind, Readonly<PollCeilings>>
> = {
  confirm: { maxAttempts: 300, maxWaitMs: 30_000 },
  retrieve: { maxAttempts: 6_000, maxWaitMs: 30_000 },
};

export const RESPONSE_ACTION_STEP_RESULT_FIELDS_BUDGET_BYTES = 8 * 1024 * 1024;
