/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import type { ClickMapResponse, ClickType } from '../../../common/click_map';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useTimeRange } from '../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../utils/time_range_query';

/**
 * The click map of one page of the application: the most clicked when `pagePath` is unset. The
 * previous response stays in `response` while the next one loads, so picking a page does not empty
 * the page picker.
 */
export const useClickMap = (
  serviceName: string,
  { pagePath, clickType, groupBy }: { pagePath: string | undefined; clickType: ClickType; groupBy: string }
) => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const last = useRef<ClickMapResponse>();

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      return apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/click_map', {
        signal,
        params: {
          path: { serviceName },
          query: {
            ...toTimeRangeQuery(timeRange, environment),
            ...(pagePath ? { pagePath } : {}),
            clickType,
            groupBy,
          },
        },
      });
    },
    [apiClient, serviceName, pagePath, clickType, groupBy, timeRange, environment],
    { unsetValueOnError: true }
  );

  if (value) {
    last.current = value;
  }
  const response = value ?? (last.current?.serviceName === serviceName ? last.current : undefined);
  return { response, isLoading: loading || (!value && !error), error, refresh };
};
