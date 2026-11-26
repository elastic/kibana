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

/** How often the runs and the health are read again while live. */
export const RUNS_REFRESH_MS = 20_000;
/** Newest runs the list shows. */
const MAX_RUNS = 50;

export interface EngineRuns {
  runs: RunSummary[];
  health?: EngineHealth;
  /** Why the runs could not be read; the list keeps the last runs read. */
  error?: string;
  /** Why the health could not be read; read apart from the runs, which need another privilege. */
  healthError?: string;
  isLoading: boolean;
  /** Reads again now. */
  refresh: () => void;
}

const toMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The space's newest runs and the engine's health, read again {@link RUNS_REFRESH_MS} after each
 * read settles while `isLive`. Each read fails on its own and keeps its last result.
 */
export function useEngineRuns({ http, isLive }: { http: HttpStart; isLive: boolean }): EngineRuns {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [health, setHealth] = useState<EngineHealth>();
  const [error, setError] = useState<string>();
  const [healthError, setHealthError] = useState<string>();
  const [isLoading, setIsLoading] = useState(false);
  // Bumped to read again. The effect below owns every read, so a slow read is cancelled, not raced.
  const [readCount, setReadCount] = useState(0);

  const refresh = useCallback(() => setReadCount((count) => count + 1), []);

  useEffect(() => {
    const controller = new AbortController();

    setIsLoading(true);
    Promise.allSettled([
      http.get<RunsResponse>(`${DETECTION_ENGINE_API_PATH}/_debug/runs`, {
        query: { size: MAX_RUNS },
        signal: controller.signal,
      }),
      http.get<EngineHealth>(`${DETECTION_ENGINE_API_PATH}/health`, { signal: controller.signal }),
    ]).then(([runsResult, healthResult]) => {
      if (controller.signal.aborted) {
        return;
      }
      if (runsResult.status === 'fulfilled') {
        setRuns(runsResult.value.runs);
        setError(undefined);
      } else {
        setError(toMessage(runsResult.reason));
      }
      if (healthResult.status === 'fulfilled') {
        setHealth(healthResult.value);
        setHealthError(undefined);
      } else {
        setHealthError(toMessage(healthResult.reason));
      }
      setIsLoading(false);
    });

    return () => controller.abort();
  }, [http, readCount]);

  useEffect(() => {
    // Scheduled once the current read settles, so a slow read always gets to finish.
    if (!isLive || isLoading) {
      return;
    }
    const timeout = setTimeout(refresh, RUNS_REFRESH_MS);
    return () => clearTimeout(timeout);
  }, [isLive, isLoading, refresh]);

  return { runs, health, error, healthError, isLoading, refresh };
}
