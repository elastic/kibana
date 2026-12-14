/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useParams, type TypeOf } from '@kbn/typed-react-router-config';
import type { OverviewFilterName, OverviewFilters } from '../../../../common/overview_filters';
import { SESSIONS_LIST_DEFAULT_PER_PAGE, type SessionSortField } from '../../../../common/sessions';
import { useDigitalExperienceParams } from '../../../hooks/use_digital_experience_params';
import type { DigitalExperienceRoutes } from '../../../routes';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import type { DurationBucket, SessionsListUrlQuery } from '../../../utils/sessions_list_query';

/** Keys that narrow the list, which `clearFilters` removes. */
const FILTER_KEYS = [
  'search',
  'browser',
  'os',
  'country',
  'entryPage',
  'withJsErrors',
  'withFailedRequests',
  'withFrustration',
  'withReplay',
  'withoutUser',
  'frustrationTarget',
  'frustrationPage',
  'duration',
] as const satisfies ReadonlyArray<keyof SessionsListUrlQuery>;

export interface SessionsListState {
  search?: string;
  browser?: string;
  os?: string;
  country?: string;
  entryPage?: string;
  withJsErrors: boolean;
  withFailedRequests: boolean;
  withFrustration: boolean;
  withReplay: boolean;
  withoutUser: boolean;
  frustrationTarget?: string;
  frustrationPage?: string;
  duration?: DurationBucket;
  sortField: SessionSortField;
  sortDirection: 'asc' | 'desc';
  page: number;
  perPage: number;
}

/** The list's state from a URL query, with the defaults of what it leaves out. */
export const sessionsListStateOf = (query: SessionsListUrlQuery): SessionsListState => ({
  search: query.search,
  browser: query.browser,
  os: query.os,
  country: query.country,
  entryPage: query.entryPage,
  withJsErrors: query.withJsErrors ?? false,
  withFailedRequests: query.withFailedRequests ?? false,
  withFrustration: query.withFrustration ?? false,
  withReplay: query.withReplay ?? false,
  withoutUser: query.withoutUser ?? false,
  frustrationTarget: query.frustrationTarget,
  frustrationPage: query.frustrationPage,
  duration: query.duration,
  sortField: query.sortField ?? 'start_time',
  sortDirection: query.sortDirection ?? 'desc',
  page: query.page ?? 0,
  perPage: query.perPage ?? SESSIONS_LIST_DEFAULT_PER_PAGE,
});

/** Whether the state narrows the list. */
export const hasSessionsListFilters = (state: SessionsListState): boolean =>
  FILTER_KEYS.some((key) => Boolean(state[key]));

/**
 * The sessions list's search, filters, sort and page from the URL, and setters that keep the other
 * params, e.g. the time range. Changing what is listed goes back to the first page.
 */
export const useSessionsListQuery = () => {
  const { query } = useDigitalExperienceParams('/{serviceName}/sessions');
  const updateUrlQuery = useUpdateUrlQuery();

  const state = useMemo(() => sessionsListStateOf(query), [query]);

  const update = useCallback(
    (patch: Partial<Record<keyof SessionsListUrlQuery, string | undefined>>, replace = false) =>
      // Paging is only kept when it's what changes.
      updateUrlQuery(patch, { replace, remove: 'page' in patch ? [] : ['page'] }),
    [updateUrlQuery]
  );

  const setSearch = useCallback(
    // Replaced, so Back doesn't step through each search as it was typed.
    (search: string) => update({ search: search.trim() || undefined }, true),
    [update]
  );

  const clearFilters = useCallback(
    () => update(Object.fromEntries(FILTER_KEYS.map((key) => [key, undefined]))),
    [update]
  );

  const hasActiveFilters = hasSessionsListFilters(state);

  return { state, update, setSearch, clearFilters, hasActiveFilters };
};

const ALERT_FILTER_KEYS = ['browser', 'os', 'country'] as const satisfies ReadonlyArray<
  (typeof FILTER_KEYS)[number] & OverviewFilterName
>;

export interface SessionsAlertFilters {
  filters: OverviewFilters;
  /** The list is also narrowed by a search or filter that alert rules can't apply. */
  hasUnsupportedFilters: boolean;
}

/**
 * The sessions list's facets as alert filters, from the URL; none off the Sessions tab. Browser, OS
 * and country hold the same values as the Overview filters of those names.
 */
export const useSessionsAlertFilters = (): SessionsAlertFilters => {
  const params = useParams('/{serviceName}/sessions', true) as
    | TypeOf<DigitalExperienceRoutes, '/{serviceName}/sessions'>
    | undefined;
  const query = params?.query;

  return useMemo(() => {
    if (!query) {
      return { filters: {}, hasUnsupportedFilters: false };
    }
    const state = sessionsListStateOf(query);
    const filters: OverviewFilters = {};
    ALERT_FILTER_KEYS.forEach((key) => {
      const value = state[key];
      if (value) {
        filters[key] = [{ value, exclude: false }];
      }
    });
    const hasUnsupportedFilters = FILTER_KEYS.some(
      (key) => !ALERT_FILTER_KEYS.some((alertKey) => alertKey === key) && Boolean(state[key])
    );
    return { filters, hasUnsupportedFilters };
  }, [query]);
};
