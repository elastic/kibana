/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Observable } from 'rxjs';
import { EMPTY, exhaustMap, scan, startWith, switchMap, timer } from 'rxjs';
import type { StreamsUnit } from '@kbn/streams-schema';
import type {
  UnitHealthClient,
  UnitLiveness,
} from '../../../services/unit_health_client/unit_health_client';
import { pageVisible$ as defaultPageVisible$ } from '../state_management/page_visibility';

/** The liveness states of the server. `satisfies` keeps each value one the schema allows. */
export const LIVENESS_STATE = {
  up: 'up',
  down: 'down',
  noHeartbeat: 'no_heartbeat',
} as const satisfies Record<string, StreamsUnit.LivenessState>;

/**
 * The outcomes of the health request that carry no liveness from the server.
 * - `pending`: no response yet.
 * - `failed`: the request failed, and there is no earlier value to keep.
 * - `notFound`: the unit was never saved (a 404), so there is no unit-based status.
 */
export const HEALTH_REQUEST_STATE = {
  pending: 'pending',
  failed: 'failed',
  notFound: 'notFound',
} as const;

export type HealthRequestState = (typeof HEALTH_REQUEST_STATE)[keyof typeof HEALTH_REQUEST_STATE];

/** What the Map knows about the unit: the liveness the server gave, or else the request state. */
export type UnitHealth = StreamsUnit.LivenessState | HealthRequestState;

const fromLiveness = (liveness: UnitLiveness | null): UnitHealth =>
  liveness === null ? HEALTH_REQUEST_STATE.notFound : liveness.state;

/** One request. It aborts when the subscriber leaves, and a failure becomes `failed`. */
const readHealth = (client: UnitHealthClient): Observable<UnitHealth> =>
  new Observable<UnitHealth>((subscriber) => {
    const controller = new AbortController();
    client.fetchHealth({ signal: controller.signal }).then(
      (liveness) => {
        subscriber.next(fromLiveness(liveness));
        subscriber.complete();
      },
      () => {
        // An abort comes from the subscriber leaving, so nobody is left to hear it.
        if (!controller.signal.aborted) subscriber.next(HEALTH_REQUEST_STATE.failed);
        subscriber.complete();
      }
    );
    return () => controller.abort();
  });

/**
 * A failed poll keeps the last value that came from a response, so a blip does not hide a unit
 * that is down. The value is `failed` only while no response has arrived.
 */
const keepLastKnown = (previous: UnitHealth, next: UnitHealth): UnitHealth =>
  next === HEALTH_REQUEST_STATE.failed && previous !== HEALTH_REQUEST_STATE.pending
    ? previous
    : next;

/**
 * The health of the unit, polled every `pollIntervalMs` while the page is visible. It starts
 * with `pending`. A hidden page stops the poll and aborts the request in flight, and the first
 * request runs as soon as the page is visible again. A slow request is never overlapped by the next.
 */
export const createUnitHealth$ = ({
  client,
  pollIntervalMs,
  pageVisible$ = defaultPageVisible$,
}: {
  client: UnitHealthClient;
  pollIntervalMs: number;
  pageVisible$?: Observable<boolean>;
}): Observable<UnitHealth> =>
  pageVisible$.pipe(
    switchMap((isVisible) =>
      isVisible ? timer(0, pollIntervalMs).pipe(exhaustMap(() => readHealth(client))) : EMPTY
    ),
    scan(keepLastKnown, HEALTH_REQUEST_STATE.pending),
    startWith(HEALTH_REQUEST_STATE.pending)
  );
