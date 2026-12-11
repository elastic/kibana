/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import type { SessionsStatusResponse } from '../../../../common/sessions';
import { useApiClient } from '../../../hooks/use_api_client';

/**
 * How often the status is checked again while sessions rebuild in the background. A build that
 * catches up takes a few seconds, so a longer wait is what a user sits through after setting up.
 */
export const STATUS_REFRESH_MS = 2_000;
/**
 * How long a rebuild is checked that often. One that lasts longer is a backfill, which no one
 * waits on second by second, and every page checking it as fast would multiply its load.
 */
export const STATUS_FAST_REFRESH_WINDOW_MS = 30_000;
export const STATUS_SLOW_REFRESH_MS = 30_000;

export interface SessionsStatusState {
  status: SessionsStatusResponse | undefined;
  loading: boolean;
  error: Error | undefined;
  refresh: () => void;
  /**
   * Refreshes unless a request is still waiting for its answer. A refresh aborts the request
   * before it, so checks that come more often than a slow status answers would never let one
   * through: whoever checks on a timer asks this way.
   */
  refreshIfIdle: () => void;
  /** Sets sessions up, again or back on, with the current user's access. */
  enable: () => Promise<void>;
  enabling: boolean;
  enableError: Error | undefined;
  /** Turns sessions off, keeping the summaries built so far. */
  disable: () => Promise<void>;
  disabling: boolean;
  disableError: Error | undefined;
}

/** A status, and how many changes (enables and disables) had finished when it was requested. */
interface Versioned {
  status: SessionsStatusResponse;
  changes: number;
}

/**
 * Whether sessions are set up and healthy, and a way to set them up. Sets them up by itself, once,
 * when the status says the current user can, and checks back while they rebuild and `isWatched`.
 */
export const useSessionsStatusState = ({
  isRequested = true,
  isWatched = true,
}: {
  /** Whether a page has needed the status yet. */
  isRequested?: boolean;
  /** Whether a page that shows it is open. */
  isWatched?: boolean;
} = {}): SessionsStatusState => {
  const apiClient = useApiClient();
  const finishedChanges = useRef(0);
  const [changed, setChanged] = useState<Versioned>();
  const [enabling, setEnabling] = useState(false);
  const [enableError, setEnableError] = useState<Error>();
  const [disabling, setDisabling] = useState(false);
  const [disableError, setDisableError] = useState<Error>();

  const {
    value: fetched,
    loading,
    error,
    refresh,
  } = useAbortableAsync(
    async ({ signal }): Promise<Versioned | undefined> => {
      if (!isRequested) {
        return undefined;
      }
      const changes = finishedChanges.current;
      return {
        status: await apiClient.fetch('GET /internal/digital_experience/sessions/status', {
          signal,
        }),
        changes,
      };
    },
    [apiClient, isRequested]
  );

  const change = useCallback(
    async (
      endpoint:
        | 'POST /internal/digital_experience/sessions/enable'
        | 'POST /internal/digital_experience/sessions/disable',
      setPending: (pending: boolean) => void,
      setError: (changeError: Error | undefined) => void
    ) => {
      setPending(true);
      setError(undefined);
      try {
        const status = await apiClient.fetch(endpoint, {});
        finishedChanges.current += 1;
        setChanged({ status, changes: finishedChanges.current });
      } catch (e) {
        setError(e);
      } finally {
        setPending(false);
      }
    },
    [apiClient]
  );
  const enable = useCallback(
    () => change('POST /internal/digital_experience/sessions/enable', setEnabling, setEnableError),
    [change]
  );
  const disable = useCallback(
    () =>
      change('POST /internal/digital_experience/sessions/disable', setDisabling, setDisableError),
    [change]
  );

  // What a change answered with stays until a status requested after it arrives, so a poll or
  // refresh that started before the change finished doesn't bring back the status from before.
  const status =
    changed && (!fetched || fetched.changes < changed.changes) ? changed.status : fetched?.status;

  // A failed attempt is not retried by itself: the prompt shows why, with a button to try again.
  const autoEnabled = useRef(false);
  const autoEnable = status?.autoEnable === true;
  useEffect(() => {
    if (autoEnable && !autoEnabled.current) {
      autoEnabled.current = true;
      enable();
    }
  }, [autoEnable, enable]);

  const rebuilding = status?.rebuilding === true || status?.mobile?.rebuilding === true;
  // Back on a page that shows the rebuild, which may have finished while no page did
  const wasWatched = useRef(isWatched);
  useEffect(() => {
    if (isWatched && !wasWatched.current && rebuilding) {
      refresh();
    }
    wasWatched.current = isWatched;
  }, [isWatched, rebuilding, refresh]);
  const requestInFlight = useRef(false);
  requestInFlight.current = loading;
  const refreshIfIdle = useCallback(() => {
    if (requestInFlight.current) {
      return;
    }
    // Until the next render says so, for a second call in the same tick.
    requestInFlight.current = true;
    refresh();
  }, [refresh]);

  // The fast checks are for the first catch-up after setup, so the window runs from when the
  // rebuild began, not from when a page came back to show it: leaving and returning during a long
  // backfill doesn't start the fast checks over.
  const rebuildStartedAt = useRef<number>();
  const [slowed, setSlowed] = useState(false);
  useEffect(() => {
    if (!rebuilding) {
      rebuildStartedAt.current = undefined;
      setSlowed(false);
      return;
    }
    rebuildStartedAt.current ??= Date.now();
    if (!isWatched) {
      return;
    }
    const fastFor = rebuildStartedAt.current + STATUS_FAST_REFRESH_WINDOW_MS - Date.now();
    if (fastFor <= 0) {
      setSlowed(true);
      return;
    }
    const timer = setTimeout(() => setSlowed(true), fastFor);
    return () => clearTimeout(timer);
  }, [rebuilding, isWatched]);
  useEffect(() => {
    if (!rebuilding || !isWatched) {
      return;
    }
    const interval = setInterval(
      refreshIfIdle,
      slowed ? STATUS_SLOW_REFRESH_MS : STATUS_REFRESH_MS
    );
    return () => clearInterval(interval);
  }, [rebuilding, isWatched, slowed, refreshIfIdle]);

  return {
    status,
    // Nothing has been fetched before the first request starts.
    loading: isRequested && (loading || (!status && !error)),
    error,
    refresh,
    refreshIfIdle,
    enable,
    enabling,
    enableError,
    disable,
    disabling,
    disableError,
  };
};
