/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import type { FunnelResponse, FunnelStepDef } from '../../../common/funnel';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useTimeRange } from '../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../utils/time_range_query';

/**
 * The funnel of `steps` of the application over the selected time range and environment. The
 * previous response stays in `response` while the next one loads, so editing the steps does not
 * empty the chart.
 */
export const useFunnel = (serviceName: string, steps: FunnelStepDef[]) => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const last = useRef<FunnelResponse>();
  const stepsParam = JSON.stringify(steps);

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      return apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/funnel', {
        signal,
        params: {
          path: { serviceName },
          query: { ...toTimeRangeQuery(timeRange, environment), steps: stepsParam },
        },
      });
    },
    [apiClient, serviceName, stepsParam, timeRange, environment],
    { unsetValueOnError: true }
  );

  if (value) {
    last.current = value;
  }
  const response = value ?? (last.current?.serviceName === serviceName ? last.current : undefined);
  return { response, isLoading: loading || (!value && !error), error, refresh };
};
