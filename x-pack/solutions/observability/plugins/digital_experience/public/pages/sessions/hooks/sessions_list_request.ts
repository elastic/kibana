/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omitBy, isUndefined } from 'lodash';
import { getDateISORange } from '@kbn/timerange';
import { useAbortableAsync } from '@kbn/react-hooks';
import { useApiClient } from '../../../hooks/use_api_client';
import { useEnvironment } from '../../../hooks/use_environment';
import { useTimeRange } from '../../../hooks/use_time_range';
import { DURATION_BUCKETS } from '../../../utils/sessions_list_query';
import type { SessionsListState } from './use_sessions_list_query';

export type SessionsDateRange = ReturnType<typeof getDateISORange>;

/**
 * The query of the sessions list API for the list's state, time range and environment: the same for
 * the Sessions tab and the list beside a session.
 */
export const sessionsListRequestQuery = ({
  dateRange,
  environment,
  state,
}: {
  dateRange: SessionsDateRange;
  environment: string | undefined;
  state: SessionsListState;
}) => {
  const duration = DURATION_BUCKETS.find(({ id }) => id === state.duration);
  return omitBy(
    {
      start: dateRange.startDate,
      end: dateRange.endDate,
      query: state.search,
      browser: state.browser,
      os: state.os,
      device: state.device,
      country: state.country,
      appVersion: state.appVersion,
      entryPage: state.entryPage,
      facets: state.facets,
      environment,
      withJsErrors: state.withJsErrors ? 'true' : undefined,
      withFailedRequests: state.withFailedRequests ? 'true' : undefined,
      withFrustration: state.withFrustration ? 'true' : undefined,
      withReplay: state.withReplay ? 'true' : undefined,
      withoutUser: state.withoutUser ? 'true' : undefined,
      frustrationTarget: state.frustrationTarget,
      frustrationPage: state.frustrationPage,
      visitedPage: state.visitedPage,
      failedRequestPage: state.failedRequestPage,
      exitPage: state.exitPage,
      sessionIds: state.sessionIds,
      experience: state.experience,
      minDurationMs: duration?.minDurationMs,
      maxDurationMs: duration?.maxDurationMs,
      sortField: state.sortField,
      sortDirection: state.sortDirection,
      page: state.page,
      perPage: state.perPage,
    },
    isUndefined
  ) as { start: string; end: string };
};

/**
 * A page of the sessions list for the list's state, in the current time range and environment: the
 * Sessions tab and the list beside a session show the same sessions, so they ask for them the same
 * way. `state` has to keep its identity while it is equal, or each render loads the list again.
 */
export const useSessionsList = ({
  serviceName,
  state,
  dateRange,
  preview = false,
  isEnabled = true,
}: {
  serviceName: string;
  state: SessionsListState;
  dateRange?: SessionsDateRange;
  preview?: boolean;
  isEnabled?: boolean;
}) => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();

  return useAbortableAsync(
    async ({ signal }) => {
      if (!isEnabled) return undefined;
      const range =
        dateRange ?? getDateISORange({ from: timeRange.rangeFrom, to: timeRange.rangeTo });
      return apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/sessions',
        {
          signal,
          params: {
            path: { serviceName },
            query: {
              ...sessionsListRequestQuery({ dateRange: range, environment, state }),
              ...(preview ? { preview: 'true' } : {}),
            },
          },
        }
      );
    },
    [apiClient, serviceName, timeRange, dateRange, environment, state, preview, isEnabled],
    { unsetValueOnError: true }
  );
};
