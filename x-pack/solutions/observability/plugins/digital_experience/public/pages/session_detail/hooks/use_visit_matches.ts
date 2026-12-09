/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import { useApiClient } from '../../../hooks/use_api_client';
import type { ActivityKind } from '../utils/visit_activity';

/**
 * The page visits of a session with activity matching a search, across the whole session: `matching`
 * is their start times, or null while there is no search, when every visit shows. A new search
 * keeps the visits of the last one until its own arrive.
 */
export const useVisitMatches = ({
  serviceName,
  sessionId,
  search,
  kinds,
}: {
  serviceName: string;
  sessionId: string;
  search: string;
  kinds: ReadonlySet<ActivityKind>;
}) => {
  const apiClient = useApiClient();
  const [matching, setMatching] = useState<ReadonlySet<string> | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const text = search.trim();

  useEffect(() => {
    if (text === '') {
      setMatching(null);
      setIsSearching(false);
      setFailed(false);
      return;
    }
    // With no kind there is nothing to match in.
    if (kinds.size === 0) {
      setMatching(new Set());
      setIsSearching(false);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    setIsSearching(true);
    setFailed(false);
    apiClient
      .fetch(
        'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visit_matches',
        {
          signal: controller.signal,
          params: {
            path: { serviceName, sessionId },
            body: { search: text, kinds: [...kinds] },
          },
        }
      )
      .then(({ startTimes }) => {
        setMatching(new Set(startTimes));
        setIsSearching(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          setIsSearching(false);
        }
      });
    return () => controller.abort();
  }, [apiClient, serviceName, sessionId, text, kinds, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  return { matching, isSearching, failed, retry };
};
