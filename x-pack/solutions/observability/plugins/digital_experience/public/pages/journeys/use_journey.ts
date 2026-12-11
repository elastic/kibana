/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import type { JourneyResponse } from '../../../common/journey';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useTimeRange } from '../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../utils/time_range_query';

/**
 * The journeys of the application from a page over the selected time range and environment: the
 * busiest opening page when `startPage` is unset. The previous response stays in `response` while
 * the next one loads, so picking a page does not empty the page picker.
 */
export const useJourney = (
  serviceName: string,
  { startPage, depth }: { startPage: string | undefined; depth: number }
) => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const last = useRef<JourneyResponse>();

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      return apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/journey',
        {
          signal,
          params: {
            path: { serviceName },
            query: {
              ...toTimeRangeQuery(timeRange, environment),
              ...(startPage ? { startPage } : {}),
              depth,
            },
          },
        }
      );
    },
    [apiClient, serviceName, startPage, depth, timeRange, environment],
    { unsetValueOnError: true }
  );

  if (value) {
    last.current = value;
  }
  const response = value ?? (last.current?.serviceName === serviceName ? last.current : undefined);
  return { response, isLoading: loading || (!value && !error), error, refresh };
};
