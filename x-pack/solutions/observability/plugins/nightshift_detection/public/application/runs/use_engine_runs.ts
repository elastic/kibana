/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core/public';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import type { EngineHealth } from '../../../common/health';
import type { RunSummary, RunsResponse } from '../../../common/run_summary';
import { toMessage } from './to_message';

/** How often the runs and the health are read again while live. */
export const RUNS_REFRESH_MS = 20_000;

export interface EngineRuns {
  runs: RunSummary[];
  health?: EngineHealth;
  /** Why the runs could not be read; the list keeps the last runs read. */
  error?: string;
  /** Why the latest health read failed; read apart from the runs, which need another privilege. */
  healthError?: string;
  /** Whether the runs are being read. */
  isLoading: boolean;
  /** Reads both again now. */
  refresh: () => void;
}

interface PolledRead<T> {
  value?: T;
  error?: string;
  isLoading: boolean;
  refresh: () => void;
}

/**
 * One read, repeated {@link RUNS_REFRESH_MS} after it settles while `isLive`. It keeps its last
 * result when a read fails, and a slow read never holds back another one.
 */
function usePolledRead<T>({
  read,
  isLive,
}: {
  read: (signal: AbortSignal) => Promise<T>;
  isLive: boolean;
}): PolledRead<T> {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState<string>();
  const [isLoading, setIsLoading] = useState(false);
  // Bumped to read again. The effect below owns every read, so a slow read is cancelled, not raced.
  const [readCount, setReadCount] = useState(0);

  const refresh = useCallback(() => setReadCount((count) => count + 1), []);

  useEffect(() => {
    const controller = new AbortController();

    setIsLoading(true);
    read(controller.signal)
      .then(
        (result) => {
          if (!controller.signal.aborted) {
            setValue(result);
            setError(undefined);
          }
        },
        (reason: unknown) => {
          if (!controller.signal.aborted) {
            setError(toMessage(reason));
          }
        }
      )
      .then(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [read, readCount]);

  useEffect(() => {
    // Scheduled once the current read settles, so a slow read always gets to finish.
    if (!isLive || isLoading) {
      return;
    }
    const timeout = setTimeout(refresh, RUNS_REFRESH_MS);
    return () => clearTimeout(timeout);
  }, [isLive, isLoading, refresh]);

  return { value, error, isLoading, refresh };
}

/**
 * The space's newest runs and the engine's health, each read and scheduled on its own, so a slow
 * or failing endpoint leaves the other view alone.
 */
export function useEngineRuns({ http, isLive }: { http: HttpStart; isLive: boolean }): EngineRuns {
  const readRuns = useCallback(
    (signal: AbortSignal) =>
      http.get<RunsResponse>(`${DETECTION_ENGINE_API_PATH}/_debug/runs`, { signal }),
    [http]
  );
  const readHealth = useCallback(
    (signal: AbortSignal) =>
      http.get<EngineHealth>(`${DETECTION_ENGINE_API_PATH}/health`, { signal }),
    [http]
  );
  const runs = usePolledRead({ read: readRuns, isLive });
  const health = usePolledRead({ read: readHealth, isLive });

  const { refresh: refreshRuns } = runs;
  const { refresh: refreshHealth } = health;
  const refresh = useCallback(() => {
    refreshRuns();
    refreshHealth();
  }, [refreshRuns, refreshHealth]);

  return {
    runs: runs.value?.runs ?? [],
    health: health.value,
    error: runs.error,
    healthError: health.error,
    isLoading: runs.isLoading,
    refresh,
  };
}
