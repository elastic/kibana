/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import type { ExperienceRating } from '../../../../../common/experience_rating';
import type { MobileSessionSortField } from '../../../../../common/mobile/sessions';
import { SESSIONS_LIST_DEFAULT_PER_PAGE } from '../../../../../common/sessions';
import { useDigitalExperienceParams } from '../../../../hooks/use_digital_experience_params';
import { useUpdateUrlQuery } from '../../../../hooks/use_update_url_query';
import {
  DURATION_BUCKETS,
  type DurationBucket,
  type SessionsListUrlQuery,
} from '../../../../utils/sessions_list_query';

export type MobileSessionIssueFilter = 'crashes' | 'freezes' | 'errors' | 'failedRequests';

export const MOBILE_ISSUE_FILTERS: readonly MobileSessionIssueFilter[] = [
  'crashes',
  'freezes',
  'errors',
  'failedRequests',
];

export interface MobileSessionsListState {
  experience: ExperienceRating | undefined;
  duration: DurationBucket | undefined;
  minDurationMs: number | undefined;
  maxDurationMs: number | undefined;
  withCrashes: boolean;
  withFreezes: boolean;
  withErrors: boolean;
  withFailedRequests: boolean;
  includeBackground: boolean;
  selectedIssues: MobileSessionIssueFilter[];
  sortField: MobileSessionSortField;
  sortDirection: 'asc' | 'desc';
  page: number;
  perPage: number;
  hasActiveListFilters: boolean;
  urlQuery: SessionsListUrlQuery;
}

const ISSUE_PARAM_KEYS: Record<MobileSessionIssueFilter, keyof SessionsListUrlQuery> = {
  crashes: 'withCrashes',
  freezes: 'withFreezes',
  errors: 'withErrors',
  failedRequests: 'withFailedRequests',
};

export const useMobileSessionsQuery = () => {
  const { query } = useDigitalExperienceParams('/{serviceName}/sessions');
  const updateUrlQuery = useUpdateUrlQuery();

  const durationBucket = useMemo(
    () => DURATION_BUCKETS.find(({ id }) => id === query.duration),
    [query.duration]
  );

  const state = useMemo<MobileSessionsListState>(() => {
    const withCrashes = Boolean(query.withCrashes);
    const withFreezes = Boolean(query.withFreezes);
    const withErrors = Boolean(query.withErrors);
    const withFailedRequests = Boolean(query.withFailedRequests);
    const includeBackground = Boolean(query.includeBackground);
    const selectedIssues: MobileSessionIssueFilter[] = [
      ...(withCrashes ? (['crashes'] as const) : []),
      ...(withFreezes ? (['freezes'] as const) : []),
      ...(withErrors ? (['errors'] as const) : []),
      ...(withFailedRequests ? (['failedRequests'] as const) : []),
    ];
    return {
      experience: query.experience,
      duration: query.duration,
      minDurationMs: durationBucket?.minDurationMs,
      maxDurationMs: durationBucket?.maxDurationMs,
      withCrashes,
      withFreezes,
      withErrors,
      withFailedRequests,
      includeBackground,
      selectedIssues,
      sortField: query.mobileSortField ?? 'start_time',
      sortDirection: query.sortDirection ?? 'desc',
      page: query.page ?? 0,
      perPage: query.perPage ?? SESSIONS_LIST_DEFAULT_PER_PAGE,
      hasActiveListFilters: Boolean(
        query.duration || query.experience || selectedIssues.length > 0 || includeBackground
      ),
      urlQuery: query,
    };
  }, [query, durationBucket]);

  const setDuration = useCallback(
    (duration: DurationBucket | undefined) => {
      updateUrlQuery({ duration, page: undefined });
    },
    [updateUrlQuery]
  );

  const setExperience = useCallback(
    (experience: ExperienceRating | undefined) => {
      updateUrlQuery({ experience, page: undefined });
    },
    [updateUrlQuery]
  );

  const toggleIssue = useCallback(
    (issue: MobileSessionIssueFilter) => {
      const key = ISSUE_PARAM_KEYS[issue];
      const active = Boolean(query[key]);
      updateUrlQuery({ [key]: active ? undefined : 'true', page: undefined });
    },
    [query, updateUrlQuery]
  );

  const clearIssues = useCallback(() => {
    updateUrlQuery({
      withCrashes: undefined,
      withFreezes: undefined,
      withErrors: undefined,
      withFailedRequests: undefined,
      page: undefined,
    });
  }, [updateUrlQuery]);

  const setIncludeBackground = useCallback(
    (include: boolean) => {
      updateUrlQuery({ includeBackground: include ? 'true' : undefined, page: undefined });
    },
    [updateUrlQuery]
  );

  const setSort = useCallback(
    (sortField: MobileSessionSortField, sortDirection: 'asc' | 'desc') => {
      updateUrlQuery({
        mobileSortField: sortField === 'start_time' ? undefined : sortField,
        sortDirection:
          sortField === 'start_time' && sortDirection === 'desc' ? undefined : sortDirection,
        page: undefined,
      });
    },
    [updateUrlQuery]
  );

  const setPage = useCallback(
    (page: number) => {
      updateUrlQuery({ page: page > 0 ? String(page) : undefined });
    },
    [updateUrlQuery]
  );

  const resetPage = useCallback(() => {
    updateUrlQuery({ page: undefined }, { replace: true });
  }, [updateUrlQuery]);

  const setPerPage = useCallback(
    (perPage: number) => {
      updateUrlQuery({
        perPage: perPage === SESSIONS_LIST_DEFAULT_PER_PAGE ? undefined : String(perPage),
        page: undefined,
      });
    },
    [updateUrlQuery]
  );

  const clearListFilters = useCallback(() => {
    updateUrlQuery({
      duration: undefined,
      experience: undefined,
      withCrashes: undefined,
      withFreezes: undefined,
      withErrors: undefined,
      withFailedRequests: undefined,
      includeBackground: undefined,
      page: undefined,
    });
  }, [updateUrlQuery]);

  return {
    state,
    setDuration,
    setExperience,
    toggleIssue,
    clearIssues,
    setIncludeBackground,
    setSort,
    setPage,
    resetPage,
    setPerPage,
    clearListFilters,
  };
};
