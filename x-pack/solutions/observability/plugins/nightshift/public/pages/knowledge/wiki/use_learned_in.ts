/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { useQuery } from '@kbn/react-query';
import type { LearnedInRun } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';

/** How long typing pauses before the search goes to the server. */
export const SEARCH_DEBOUNCE_MS = 250;
/** Runs listed with no search: enough for five of each kind to be in it. */
export const RECENT_LIMIT = 50;
export const SEARCH_LIMIT = 20;
export const RECENT_PER_KIND = 5;

/** A value that follows `value` after it has stopped changing for `delay` ms. */
export const useDebounced = <T>(value: T, delay = SEARCH_DEBOUNCE_MS): T => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
};

/**
 * The runs (investigations, scans, chats) that produced knowledge, newest first. With a query
 * the server searches their labels, so this works however many investigations there are.
 */
export const useLearnedInRuns = ({
  query = '',
  enabled = true,
}: { query?: string; enabled?: boolean } = {}) => {
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const text = query.trim();
  return useQuery({
    queryKey: ['nightshift.learnedIn', 'runs', text],
    enabled: enabled && client !== undefined,
    staleTime: 15_000,
    queryFn: ({ signal }) =>
      client!.fetch('GET /internal/nightshift/learned_in', {
        signal: signal ?? null,
        params: {
          query: { ...(text ? { query: text } : {}), limit: text ? SEARCH_LIMIT : RECENT_LIMIT },
        },
      }),
  });
};

/** The first `RECENT_PER_KIND` runs of a kind, in the order given (newest first). */
export const recentOfKind = (runs: readonly LearnedInRun[], kind: LearnedInRun['kind']) =>
  runs.filter((run) => run.kind === kind).slice(0, RECENT_PER_KIND);

/** How many entries all the runs of a kind hold, from the runs listed. */
export const countOfKind = (runs: readonly LearnedInRun[], kind: LearnedInRun['kind']): number =>
  runs.filter((run) => run.kind === kind).reduce((sum, run) => sum + run.count, 0);
