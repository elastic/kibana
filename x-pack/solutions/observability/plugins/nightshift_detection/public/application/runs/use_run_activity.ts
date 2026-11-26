/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core/public';
import type { ActivityEntry, ActivityResponse } from '../../../common/activity';
import { MAX_ACTIVITY_PAGE_SIZE } from '../../../common/activity';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';

export interface RunActivity {
  /** Oldest first, the order the run recorded them in. */
  entries: ActivityEntry[];
  /** The run recorded more than one page, so only its newest entries are shown. */
  isTruncated: boolean;
  error?: string;
  isLoading: boolean;
}

/** One run's activity entries, read once: the newest page of them. */
export function useRunActivity({ http, runId }: { http: HttpStart; runId: string }): RunActivity {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [isTruncated, setIsTruncated] = useState(false);
  const [error, setError] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    http
      .get<ActivityResponse>(`${DETECTION_ENGINE_API_PATH}/activity`, {
        query: { run_id: runId, size: MAX_ACTIVITY_PAGE_SIZE },
        signal: controller.signal,
      })
      .then((response) => {
        // Ordered by the recorder's sequence, not by timestamps, which can tie or step back.
        setEntries([...response.entries].sort((left, right) => left.sequence - right.sequence));
        setIsTruncated(response.search_after !== undefined);
      })
      .catch((readError: unknown) => {
        if (!controller.signal.aborted) {
          setError(readError instanceof Error ? readError.message : String(readError));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [http, runId]);

  return { entries, isTruncated, error, isLoading };
}
