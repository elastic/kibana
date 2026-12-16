/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@kbn/react-query';
import type { Severity, SeverityCounts } from '@kbn/nightshift-investigations-plugin/common';
import type {
  InvestigationSeverityCounts,
  InvestigationSummary,
} from '@kbn/agentic-investigations-plugin/common';
import { useStatusSignal } from '@kbn/agentic-investigations-plugin/public';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_SEVERITY_COUNTS_URL,
} from './shared_investigations_api';
import { useKibana } from '../../hooks/use_kibana';
import {
  NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
  useFetchInvestigations,
  type FetchInvestigationsResult,
} from './use_fetch_investigations';

/**
 * Only the in-progress section polls. It is the one section that changes on its own, and the
 * only one shallow enough to refetch cheaply — a refetch re-requests every loaded page, so
 * polling a section the user has paged through multiplies requests per tick. The others are
 * refetched on the edge where work leaves this section instead.
 */
const IN_PROGRESS_REFETCH_INTERVAL_MS = 5_000;

/**
 * `not-rated` holds the investigations nothing works on that have no severity: the agent did not
 * record one, for example because its run ended early. A run that did not finish leaves the
 * investigation in its severity section, marked failed or incomplete.
 */
export type InvestigationSectionId = 'in-progress' | Severity | 'not-rated' | 'closed';

export interface InvestigationSectionState extends FetchInvestigationsResult {
  id: InvestigationSectionId;
}

export interface InvestigationSectionsResult {
  sections: InvestigationSectionState[];
  severityCounts: SeverityCounts;
  /** How many of those counted investigations did not finish their latest run. */
  failedSeverityCounts: SeverityCounts;
  /**
   * Open finished counts with the page time window but without the search query.
   * Tiles use this so a filter that zeros a tier does not treat that tier as never present.
   */
  unfilteredSeverityCounts: SeverityCounts;
  /** The counts query is separate from the sections, so it settles on its own schedule. */
  areSeverityCountsLoading: boolean;
  /** True while the no-search baseline counts are still loading under an active search. */
  areUnfilteredSeverityCountsLoading: boolean;
  /** New filters are loading while the counts still show the previous ones. */
  areSeverityCountsStale: boolean;
  /** True when the finished open counts could not be loaded — do not treat zeros as a clear backlog. */
  hasSeverityCountsError: boolean;
  hasActiveInvestigations: boolean;
  /** Running investigations per the API total (not capped by the in-progress page size). */
  activeInvestigationCount: number;
  isInitialLoading: boolean;
  /** True while any open section is still on its first load (ignores Closed). */
  isOpenInitialLoading: boolean;
  isFetching: boolean;
  /** Investigations matching the current filters, each counted once: the sections are disjoint. */
  totalCount: number;
  /** Open investigations matching the current filters (excludes Closed). */
  openTotalCount: number;
  /** Open investigations loaded across the open sections (excludes Closed). */
  loadedCount: number;
  refetchAll: () => void;
}

const toInvestigationIds = (investigations: InvestigationSummary[]): Set<string> =>
  new Set(investigations.map(({ id }) => id));

const tierSection = (severity: Severity) => ({
  inProgress: false,
  severities: [severity],
});

const toSeverityCounts = (counts: InvestigationSeverityCounts | undefined): SeverityCounts => ({
  critical: counts?.critical ?? 0,
  high: counts?.high ?? 0,
  medium: counts?.medium ?? 0,
  low: counts?.low ?? 0,
});

const toSectionState = ({
  id,
  queryResult,
}: {
  id: InvestigationSectionId;
  queryResult: FetchInvestigationsResult;
}): InvestigationSectionState => ({
  id,
  ...queryResult,
});

export const useInvestigationSections = ({
  query,
  updatedAfter,
  updatedBefore,
}: {
  query?: string;
  /** Only investigations last modified within this window (ISO 8601). */
  updatedAfter?: string;
  updatedBefore?: string;
} = {}): InvestigationSectionsResult => {
  const updatedWindow = { updatedAfter, updatedBefore };
  // Changing any filter starts a different list, so it is not a finished investigation.
  const filterKey = JSON.stringify([query, updatedAfter, updatedBefore]);
  const { http, agenticInvestigations } = useKibana().services;

  // A running investigation's `updated_at` does not move with tool calls, so a window ending at
  // now would hide work that is happening right now. Treat it as modified "now": only a range that
  // ended in the past filters the in-progress section.
  const inProgressWindow = updatedBefore ? updatedWindow : {};
  const inProgress = useFetchInvestigations({
    inProgress: true,
    query,
    ...inProgressWindow,
    refetchInterval: IN_PROGRESS_REFETCH_INTERVAL_MS,
  });

  // Use the API total so the hero is not capped by the in-progress page size.
  const activeInvestigationCount = inProgress.matchTotal;
  const hasActiveInvestigations = activeInvestigationCount > 0;

  const critical = useFetchInvestigations({ ...tierSection('critical'), query, ...updatedWindow });
  const high = useFetchInvestigations({ ...tierSection('high'), query, ...updatedWindow });
  const medium = useFetchInvestigations({ ...tierSection('medium'), query, ...updatedWindow });
  const low = useFetchInvestigations({ ...tierSection('low'), query, ...updatedWindow });
  const notRated = useFetchInvestigations({
    inProgress: false,
    severities: ['none'],
    query,
    ...updatedWindow,
  });

  const closed = useFetchInvestigations({
    inProgress: false,
    status: 'closed',
    query,
    ...updatedWindow,
  });

  const hasSearchQuery = Boolean(query?.trim());
  const severityCountsTimeQuery = {
    ...(updatedAfter ? { updated_after: updatedAfter } : {}),
    ...(updatedBefore ? { updated_before: updatedBefore } : {}),
  };

  const fetchSeverityCounts = (
    filters: Record<string, string | boolean>,
    signal: AbortSignal | undefined
  ) =>
    http.get<InvestigationSeverityCounts>(SHARED_INVESTIGATIONS_SEVERITY_COUNTS_URL, {
      version: SHARED_INVESTIGATIONS_API_VERSION,
      query: { in_progress: false, status: 'open', ...filters },
      signal,
    });

  // A running investigation starts at medium and its severity can still change, so it is not
  // counted under a tier until it finishes — same as the sections below. Open-only so tiles,
  // section lists, and the hero "needs you" / status dot stay aligned.
  const severityCountsQuery = useQuery({
    queryKey: [
      ...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
      'severityCounts',
      query,
      updatedAfter,
      updatedBefore,
    ],
    enabled: agenticInvestigations != null,
    queryFn: ({ signal }) =>
      fetchSeverityCounts({ ...(query ? { query } : {}), ...severityCountsTimeQuery }, signal),
    keepPreviousData: true,
  });

  // The same counts narrowed to investigations whose latest run did not finish, so a tile can mark
  // a tier that holds one. Like the filtered counts, it follows the search.
  const failedSeverityCountsQuery = useQuery({
    queryKey: [
      ...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
      'failedSeverityCounts',
      query,
      updatedAfter,
      updatedBefore,
    ],
    enabled: agenticInvestigations != null,
    queryFn: ({ signal }) =>
      fetchSeverityCounts(
        { failed: true, ...(query ? { query } : {}), ...severityCountsTimeQuery },
        signal
      ),
    keepPreviousData: true,
  });

  // Same window as the filtered counts, but without search — only needed while a query is active.
  // Key uses a separate family (`severityCountsBaseline`) so a search for the literal text
  // "unfiltered" cannot collide with the filtered `severityCounts` + query slot.
  const unfilteredSeverityCountsQuery = useQuery({
    queryKey: [
      ...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
      'severityCountsBaseline',
      updatedAfter,
      updatedBefore,
    ],
    enabled: agenticInvestigations != null && hasSearchQuery,
    queryFn: ({ signal }) => fetchSeverityCounts(severityCountsTimeQuery, signal),
    keepPreviousData: true,
  });

  const { refetch: refetchCritical } = critical;
  const { refetch: refetchHigh } = high;
  const { refetch: refetchMedium } = medium;
  const { refetch: refetchLow } = low;
  const { refetch: refetchNotRated } = notRated;
  const { refetch: refetchClosed } = closed;
  const { refetch: refetchSeverityCounts } = severityCountsQuery;
  const { refetch: refetchFailedSeverityCounts } = failedSeverityCountsQuery;
  const { refetch: refetchUnfilteredSeverityCounts } = unfilteredSeverityCountsQuery;

  // An investigation leaving the in-progress section landed in one of the others, so the rest are
  // stale the moment one finishes; one entering it left one of the others, so they are stale then
  // too. Two signals are needed to see that: a loaded id disappearing
  // catches one finishing while another starts in the same tick, which leaves the total flat; a
  // shrinking total catches one finishing past the loaded window, where the loaded ids never move.
  const inProgressInvestigations = inProgress.investigations;
  const hasInProgressBaseline = useRef(false);
  const previousInProgress = useRef({
    query: filterKey,
    total: inProgress.matchTotal,
    ids: toInvestigationIds(inProgressInvestigations),
  });

  useEffect(() => {
    // The first page arriving is not a change: there is nothing earlier to compare it with.
    if (inProgress.isPreviousData || inProgress.isInitialLoading) {
      return;
    }

    const ids = toInvestigationIds(inProgressInvestigations);
    const previous = previousInProgress.current;
    previousInProgress.current = { query: filterKey, total: inProgress.matchTotal, ids };

    if (previous.query !== filterKey || !hasInProgressBaseline.current) {
      hasInProgressBaseline.current = true;
      return;
    }

    // One leaving the in-progress section lands in another one. One entering it from another one
    // (a retried investigation) is still listed there until that section is read again; new work
    // is listed nowhere yet, so it needs no refetch.
    const hasLeft =
      inProgress.matchTotal < previous.total || [...previous.ids].some((id) => !ids.has(id));
    const listedElsewhere = toInvestigationIds([
      ...critical.investigations,
      ...high.investigations,
      ...medium.investigations,
      ...low.investigations,
      ...notRated.investigations,
    ]);
    const hasEntered = [...ids].some((id) => !previous.ids.has(id) && listedElsewhere.has(id));

    if (!hasLeft && !hasEntered) {
      return;
    }

    refetchCritical();
    refetchHigh();
    refetchMedium();
    refetchLow();
    refetchNotRated();
    refetchClosed();
    void refetchSeverityCounts();
    void refetchFailedSeverityCounts();
    if (hasSearchQuery) {
      void refetchUnfilteredSeverityCounts();
    }
  }, [
    filterKey,
    hasSearchQuery,
    inProgress.matchTotal,
    inProgress.isPreviousData,
    inProgress.isInitialLoading,
    inProgressInvestigations,
    critical.investigations,
    high.investigations,
    medium.investigations,
    low.investigations,
    notRated.investigations,
    refetchCritical,
    refetchHigh,
    refetchMedium,
    refetchLow,
    refetchNotRated,
    refetchClosed,
    refetchSeverityCounts,
    refetchFailedSeverityCounts,
    refetchUnfilteredSeverityCounts,
  ]);

  const openSections = useMemo(
    () => [
      toSectionState({ id: 'in-progress', queryResult: inProgress }),
      toSectionState({ id: 'critical', queryResult: critical }),
      toSectionState({ id: 'high', queryResult: high }),
      toSectionState({ id: 'medium', queryResult: medium }),
      toSectionState({ id: 'low', queryResult: low }),
      toSectionState({ id: 'not-rated', queryResult: notRated }),
    ],
    [inProgress, critical, high, medium, low, notRated]
  );

  const sections = useMemo(
    () => [...openSections, toSectionState({ id: 'closed', queryResult: closed })],
    [openSections, closed]
  );

  const severityCounts = useMemo(
    () => toSeverityCounts(severityCountsQuery.data),
    [severityCountsQuery.data]
  );

  const failedSeverityCounts = useMemo(
    () => toSeverityCounts(failedSeverityCountsQuery.data),
    [failedSeverityCountsQuery.data]
  );

  const unfilteredSeverityCounts = useMemo(() => {
    if (!hasSearchQuery) {
      return severityCounts;
    }
    if (unfilteredSeverityCountsQuery.data != null) {
      return toSeverityCounts(unfilteredSeverityCountsQuery.data);
    }
    // Baseline still missing or failed: never invent four zeros as "never present" — that would
    // hollow every tile, including tiers with positive filtered counts. Fall back to filtered
    // counts so visible tiers stay present; filtered-to-zero tiers may look muted until baseline
    // recovers.
    return severityCounts;
  }, [hasSearchQuery, severityCounts, unfilteredSeverityCountsQuery.data]);

  const refetchAll = useCallback(() => {
    for (const section of sections) {
      section.refetch();
    }
    void refetchSeverityCounts();
    void refetchFailedSeverityCounts();
    if (hasSearchQuery) {
      void refetchUnfilteredSeverityCounts();
    }
  }, [
    sections,
    refetchSeverityCounts,
    refetchFailedSeverityCounts,
    hasSearchQuery,
    refetchUnfilteredSeverityCounts,
  ]);

  // Status toggles in the investigation flyout run on an isolated QueryClient, so closing a
  // finished investigation would not refresh this page's open/closed lists and counts otherwise.
  useStatusSignal(refetchAll);

  return {
    sections,
    severityCounts,
    failedSeverityCounts,
    unfilteredSeverityCounts,
    areSeverityCountsLoading: severityCountsQuery.isInitialLoading,
    areUnfilteredSeverityCountsLoading:
      hasSearchQuery && unfilteredSeverityCountsQuery.isInitialLoading,
    areSeverityCountsStale: severityCountsQuery.isPreviousData,
    hasSeverityCountsError: severityCountsQuery.isError,
    hasActiveInvestigations,
    activeInvestigationCount,
    isInitialLoading: sections.some((section) => section.isInitialLoading),
    isOpenInitialLoading: openSections.some((section) => section.isInitialLoading),
    isFetching: sections.some((section) => section.isFetching),
    totalCount: sections.reduce((sum, section) => sum + section.total, 0),
    openTotalCount: openSections.reduce((sum, section) => sum + section.total, 0),
    loadedCount: openSections.reduce((sum, section) => sum + section.investigations.length, 0),
    refetchAll,
  };
};
