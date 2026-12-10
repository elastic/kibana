/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import { useAbortableAsync } from '@kbn/react-hooks';
import { useApiClient } from '../../../hooks/use_api_client';
import { useEnvironment } from '../../../hooks/use_environment';
import { useEqualValue } from '../../../hooks/use_equal_value';
import { useTimeRange } from '../../../hooks/use_time_range';
import { sessionsListRequestQuery } from './sessions_list_request';
import type { SessionsListState } from './use_sessions_list_query';

const DEFAULT_PAGING = {
  sortField: 'start_time',
  sortDirection: 'desc',
  page: 0,
  perPage: 25,
} as const;

/** The sessions chart's request: the list's, but for its sorting and paging. */
export const sessionsHistogramRequestQuery = (
  ...args: Parameters<typeof sessionsListRequestQuery>
) =>
  omit(sessionsListRequestQuery(...args), ['sortField', 'sortDirection', 'page', 'perPage']) as {
    start: string;
    end: string;
  };

export const useSessionsHistogram = ({
  serviceName,
  state,
  isEnabled,
}: {
  serviceName: string;
  state: SessionsListState;
  /** A collapsed chart reads nothing. */
  isEnabled: boolean;
}) => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  // Paging and sorting don't change the chart, so they stay out of what it is fetched for. The
  // request is built when it is sent: a relative range resolves to new times each time it is.
  const filterState = useEqualValue(omit(state, ['sortField', 'sortDirection', 'page', 'perPage']));

  return useAbortableAsync(
    async ({ signal }) => {
      if (!isEnabled) {
        return undefined;
      }
      const query = sessionsHistogramRequestQuery({
        timeRange,
        environment,
        state: { ...DEFAULT_PAGING, ...filterState },
      });
      return apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/sessions_histogram',
        { signal, params: { path: { serviceName }, query } }
      );
    },
    [apiClient, serviceName, timeRange, environment, filterState, isEnabled],
    { unsetValueOnError: true }
  );
};
