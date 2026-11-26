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
import { toMessage } from './to_message';

export interface RunActivity {
  /** Oldest first, the order the run recorded them in. */
  entries: ActivityEntry[];
  /** The read filled a whole page, so older entries may be missing. */
  isTruncated: boolean;
  error?: string;
  isLoading: boolean;
}

/** One run's activity entries, read once: the newest page of them. */
export function useRunActivity({ http, runId }: { http: HttpStart; runId: string }): RunActivity {
  const [page, setPage] = useState<{ entries: ActivityEntry[]; isTruncated: boolean }>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();

    http
      .get<ActivityResponse>(`${DETECTION_ENGINE_API_PATH}/activity`, {
        query: { run_id: runId, size: MAX_ACTIVITY_PAGE_SIZE },
        signal: controller.signal,
      })
      .then(
        ({ entries, search_after: searchAfter }) =>
          setPage({
            // Ordered by the recorder's sequence, not by timestamps, which can tie or step back.
            entries: [...entries].sort((left, right) => left.sequence - right.sequence),
            isTruncated: searchAfter !== undefined,
          }),
        (readError: unknown) => {
          if (!controller.signal.aborted) {
            setError(toMessage(readError));
          }
        }
      );

    return () => controller.abort();
  }, [http, runId]);

  return {
    entries: page?.entries ?? [],
    isTruncated: page?.isTruncated ?? false,
    error,
    isLoading: page === undefined && error === undefined,
  };
}
