/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitHealthClient, UnitHealthResult } from './unit_health_client';

export type HealthFixtureScenario =
  | 'up'
  | 'down'
  | 'downNeverCameUp'
  | 'noHeartbeat'
  | 'notFound'
  | 'requestFailure';

const LAST_SEEN = '2026-12-04T12:00:00.000Z';

const HEALTH_FIXTURE_RESULTS: Record<
  Exclude<HealthFixtureScenario, 'requestFailure'>,
  UnitHealthResult
> = {
  up: { kind: 'liveness', liveness: { state: 'up', last_seen: LAST_SEEN } },
  down: { kind: 'liveness', liveness: { state: 'down', last_seen: LAST_SEEN } },
  // A new unit that never sent a heartbeat.
  downNeverCameUp: { kind: 'liveness', liveness: { state: 'down', last_seen: null } },
  noHeartbeat: { kind: 'liveness', liveness: { state: 'no_heartbeat', last_seen: null } },
  // The unit was never saved.
  notFound: { kind: 'none' },
};

const createAbortError = () => new DOMException('The request was aborted', 'AbortError');

const createServiceUnavailableError = () =>
  Object.assign(new Error('Service Unavailable'), {
    body: { statusCode: 503, error: 'Service Unavailable', message: 'Service Unavailable' },
  });

const waitOrAbort = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    const timeout = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timeout);
        reject(createAbortError());
      },
      { once: true }
    );
  });

/**
 * Same interface as the real client, for tests and local work. `delayMs` makes a slow response
 * that rejects when the signal aborts. `requestFailure` throws as a 503 does.
 */
export const createFixtureUnitHealthClient = ({
  scenario,
  delayMs = 0,
}: {
  scenario: HealthFixtureScenario;
  delayMs?: number;
}): UnitHealthClient => ({
  fetchHealth: async ({ signal }) => {
    if (delayMs > 0) {
      await waitOrAbort(delayMs, signal);
    } else if (signal.aborted) {
      throw createAbortError();
    }

    if (scenario === 'requestFailure') {
      throw createServiceUnavailableError();
    }

    return HEALTH_FIXTURE_RESULTS[scenario];
  },
});
