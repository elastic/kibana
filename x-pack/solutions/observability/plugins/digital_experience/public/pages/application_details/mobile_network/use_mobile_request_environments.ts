/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAbortableAsync } from '@kbn/react-hooks';
import { useApiClient } from '../../../hooks/use_api_client';
import { useTimeRange } from '../../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../../utils/time_range_query';

export interface MobileRequestEnvironmentsState {
  /** The environments the requests were made in, `undefined` until they load. */
  environments: string[] | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

/**
 * The environments of the Network tab's picker, over the URL's range alone: the filters, KQL query
 * and selected environment don't change them, so they aren't read again when those do.
 */
export const useMobileRequestEnvironments = (
  serviceName: string
): MobileRequestEnvironmentsState => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/network/environments',
        // Resolved when called, so a refresh reads up to "now" again.
        { signal, params: { path: { serviceName }, query: toTimeRangeQuery(timeRange, undefined) } }
      ),
    [apiClient, serviceName, timeRange],
    { unsetValueOnError: true }
  );
  return { environments: value?.environments, isLoading: loading, error, refresh };
};
