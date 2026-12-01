/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AggregateQuery, Filter, Query, TimeRange } from '@kbn/es-query';
import { useEffect, useMemo } from 'react';
import { BehaviorSubject } from 'rxjs';
import type { PublishingSubject } from '../../publishing_subject';
import {
  areFiltersEqualForFetch,
  isQueryEqualForFetch,
  isTimeRangeEqualForFetch,
} from './fetch_context';

export interface PublishesTimeslice {
  timeslice$: PublishingSubject<[number, number] | undefined>;
}

export interface PublishesTimeRange extends Partial<PublishesTimeslice> {
  timeRange$: PublishingSubject<TimeRange | undefined>;
  timeRestore$?: PublishingSubject<boolean | undefined>;
}

/**
 * Time range of the publisher's current search session, with relative dates (e.g. `now-15m`)
 * resolved to the absolute dates the session's requests are built from.
 * Children fetch with it instead of `timeRange$` when it is defined.
 */
export interface PublishesResolvedTimeRange {
  resolvedTimeRange$: PublishingSubject<TimeRange | undefined>;
  /**
   * Resolves the relative dates of a range of the publisher's children, such as a panel's own
   * time range, against the same `now` as `resolvedTimeRange$`.
   *
   * That `now` is the search session's, not the wall clock: the session service pins it to the
   * session's start time. Pinning it keeps a relative range (e.g. `now-1h`) resolving to the same
   * absolute dates for the whole session, so the requests built from it are deterministic.
   */
  resolveTimeRange: (timeRange: TimeRange) => TimeRange;
}

export type PublishesWritableTimeRange = PublishesTimeRange & {
  setTimeRange: (timeRange: TimeRange | undefined) => void;
};

export interface PublishesFilters {
  filters$: PublishingSubject<Filter[] | undefined>;
}

export type PublishesUnifiedSearch = PublishesTimeRange &
  PublishesFilters & {
    isCompatibleWithUnifiedSearch?: () => boolean;
    canEditUnifiedSearch?: () => boolean;
    query$: PublishingSubject<Query | AggregateQuery | undefined>;
  };

export type PublishesWritableUnifiedSearch = PublishesUnifiedSearch &
  PublishesWritableTimeRange & {
    setFilters: (filters: Filter[] | undefined) => void;
    setQuery: (query: Query | undefined) => void;
  };

export const apiPublishesTimeslice = (
  unknownApi: null | unknown
): unknownApi is PublishesTimeslice => {
  return Boolean(unknownApi && (unknownApi as PublishesTimeslice)?.timeslice$ !== undefined);
};

export const apiPublishesTimeRange = (
  unknownApi: null | unknown
): unknownApi is PublishesTimeRange => {
  return Boolean(unknownApi && (unknownApi as PublishesTimeRange)?.timeRange$ !== undefined);
};

export const apiPublishesResolvedTimeRange = (
  unknownApi: null | unknown
): unknownApi is PublishesResolvedTimeRange => {
  return Boolean(
    unknownApi && (unknownApi as PublishesResolvedTimeRange)?.resolvedTimeRange$ !== undefined
  );
};

export const apiPublishesFilters = (unknownApi: unknown): unknownApi is PublishesFilters => {
  return Boolean(unknownApi && (unknownApi as PublishesFilters)?.filters$ !== undefined);
};

export const apiPublishesUnifiedSearch = (
  unknownApi: null | unknown
): unknownApi is PublishesUnifiedSearch => {
  return Boolean(
    unknownApi &&
    apiPublishesTimeRange(unknownApi) &&
    apiPublishesFilters(unknownApi) &&
    (unknownApi as PublishesUnifiedSearch)?.query$ !== undefined
  );
};

export const apiPublishesPartialUnifiedSearch = (
  unknownApi: null | unknown
): unknownApi is Partial<PublishesUnifiedSearch> => {
  return Boolean(
    apiPublishesTimeRange(unknownApi) ||
    apiPublishesFilters(unknownApi) ||
    (unknownApi as PublishesUnifiedSearch)?.query$ !== undefined
  );
};

export const apiPublishesWritableUnifiedSearch = (
  unknownApi: null | unknown
): unknownApi is PublishesWritableUnifiedSearch => {
  return (
    apiPublishesUnifiedSearch(unknownApi) &&
    typeof (unknownApi as PublishesWritableUnifiedSearch).setTimeRange === 'function' &&
    typeof (unknownApi as PublishesWritableUnifiedSearch).setFilters === 'function' &&
    typeof (unknownApi as PublishesWritableUnifiedSearch).setQuery === 'function'
  );
};

/**
 * React hook that converts search props into search observable API
 */
export function useSearchApi({
  filters,
  query,
  timeRange,
}: {
  filters?: Filter[];
  query?: Query | AggregateQuery;
  timeRange?: TimeRange;
}) {
  const searchApi = useMemo(() => {
    return {
      filters$: new BehaviorSubject<Filter[] | undefined>(filters),
      query$: new BehaviorSubject<Query | AggregateQuery | undefined>(query),
      timeRange$: new BehaviorSubject<TimeRange | undefined>(timeRange),
    };
    // filters, query, timeRange only used as initial values. Changes do not effect memoized value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!areFiltersEqualForFetch(searchApi.filters$.getValue(), filters)) {
      searchApi.filters$.next(filters);
    }
  }, [filters, searchApi.filters$]);

  useEffect(() => {
    if (!isQueryEqualForFetch(searchApi.query$.getValue(), query)) {
      searchApi.query$.next(query);
    }
  }, [query, searchApi.query$]);

  useEffect(() => {
    if (!isTimeRangeEqualForFetch(searchApi.timeRange$.getValue(), timeRange)) {
      searchApi.timeRange$.next(timeRange);
    }
  }, [timeRange, searchApi.timeRange$]);

  return searchApi;
}
