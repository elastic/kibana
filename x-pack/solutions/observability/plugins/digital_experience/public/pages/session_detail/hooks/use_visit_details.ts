/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { chunk } from 'lodash';
import {
  SESSION_VISITS_MAX_PER_REQUEST,
  type SessionVisitDetail,
} from '../../../../common/sessions';
import { useApiClient } from '../../../hooks/use_api_client';

export type VisitDetailsState =
  | { status: 'loaded'; detail: SessionVisitDetail }
  | { status: 'error' };

/** Visits asked for within this long go in one request, as opening many at once does. */
const BATCH_DELAY_MS = 40;

/**
 * The visits whose details are kept, the ones loaded last. A visit past it is asked for again if it
 * is opened or comes into view. More than the visits a page keeps open without windowing, and than
 * the windowed list draws, so that the ones on screen are never the ones let go.
 */
export const MAX_CACHED_VISITS = 120;

/**
 * What happened in the page visits of a session, loaded as they are asked for: the ones asked for
 * together go in one request, and each is loaded once. A visit that is not in the returned states
 * is loading or not asked for.
 */
export const useVisitDetails = ({
  serviceName,
  sessionId,
}: {
  serviceName: string;
  sessionId: string;
}) => {
  const apiClient = useApiClient();
  const [states, setStates] = useState<ReadonlyMap<string, VisitDetailsState>>(() => new Map());
  // Visits asked for and not failed: loading or loaded.
  const asked = useRef(new Set<string>());
  // The loaded visits, the oldest first.
  const loadedOrder = useRef<string[]>([]);
  const queue = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const controller = useRef(new AbortController());

  const settle = useCallback((entries: Array<[string, VisitDetailsState]>) => {
    const order = loadedOrder.current;
    entries.forEach(([startTime, state]) => {
      const at = order.indexOf(startTime);
      if (at >= 0) {
        order.splice(at, 1);
      }
      if (state.status === 'loaded') {
        order.push(startTime);
      }
    });
    const evicted = order.splice(0, Math.max(0, order.length - MAX_CACHED_VISITS));
    evicted.forEach((startTime) => asked.current.delete(startTime));
    setStates((previous) => {
      const next = new Map(previous);
      entries.forEach(([startTime, state]) => next.set(startTime, state));
      evicted.forEach((startTime) => next.delete(startTime));
      return next;
    });
  }, []);

  const loadBatch = useCallback(
    async (startTimes: string[]) => {
      const { signal } = controller.current;
      try {
        const { visits } = await apiClient.fetch(
          'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visits',
          { signal, params: { path: { serviceName, sessionId }, body: { startTimes } } }
        );
        const byStart = new Map(visits.map((detail) => [detail.startTime, detail]));
        settle(
          startTimes.map((startTime): [string, VisitDetailsState] => {
            const detail = byStart.get(startTime);
            if (detail) {
              return [startTime, { status: 'loaded', detail }];
            }
            // Gone from the session: asked again when retried, as after a failed request.
            asked.current.delete(startTime);
            return [startTime, { status: 'error' }];
          })
        );
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        startTimes.forEach((startTime) => asked.current.delete(startTime));
        settle(
          startTimes.map((startTime): [string, VisitDetailsState] => [
            startTime,
            { status: 'error' },
          ])
        );
      }
    },
    [apiClient, serviceName, sessionId, settle]
  );

  const flush = useCallback(() => {
    timer.current = undefined;
    const startTimes = [...queue.current];
    queue.current.clear();
    chunk(startTimes, SESSION_VISITS_MAX_PER_REQUEST).forEach((batch) => {
      loadBatch(batch);
    });
  }, [loadBatch]);

  /** Asks for the visit's details, once: a visit that is loading or loaded is left as it is. */
  const request = useCallback(
    (startTime: string) => {
      if (asked.current.has(startTime)) {
        return;
      }
      asked.current.add(startTime);
      queue.current.add(startTime);
      timer.current ??= setTimeout(flush, BATCH_DELAY_MS);
    },
    [flush]
  );

  /** Asks again for a visit whose details failed to load. */
  const retry = useCallback(
    (startTime: string) => {
      setStates((previous) => {
        const next = new Map(previous);
        next.delete(startTime);
        return next;
      });
      request(startTime);
    },
    [request]
  );

  useEffect(() => {
    const { current: queued } = queue;
    const { current: requested } = asked;
    const { current: loaded } = loadedOrder;
    // Made here, so that a remount, which StrictMode does in development, loads again.
    const abortController = new AbortController();
    controller.current = abortController;
    return () => {
      abortController.abort();
      clearTimeout(timer.current);
      timer.current = undefined;
      queued.clear();
      requested.clear();
      loaded.length = 0;
    };
  }, []);

  return { states, request, retry };
};
