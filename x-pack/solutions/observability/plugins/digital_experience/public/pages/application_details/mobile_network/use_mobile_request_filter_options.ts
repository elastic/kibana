/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAbortableAsync } from '@kbn/react-hooks';
import { useApiClient } from '../../../hooks/use_api_client';
import { useFormatters } from '../../../hooks/use_formatters';
import type { MobileFilterOptionsState } from '../mobile_overview/use_mobile_filter_options';
import { useMobileFiltersQuery } from '../mobile_overview/use_mobile_filters_query';

export interface MobileRequestFilterOptionsState extends MobileFilterOptionsState {
  /** The environments the requests were made in, `undefined` until they load. */
  environments: string[] | undefined;
}

/**
 * The values of each mobile filter with their requests on the Network tab, over the URL's filters,
 * range and the tab's KQL query: each request's own values, as the tab filters them.
 */
export const useMobileRequestFilterOptions = (
  serviceName: string
): MobileRequestFilterOptionsState => {
  const apiClient = useApiClient();
  // The time zone the KQL query's dates are read in, as the tables' and trends' are.
  const { timeZone } = useFormatters();
  const { toQuery } = useMobileFiltersQuery({ timeZone, tab: 'network' });

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/network/filter_options',
        { signal, params: { path: { serviceName }, query: toQuery() } }
      ),
    [apiClient, serviceName, toQuery],
    { unsetValueOnError: true }
  );
  return {
    options: value?.options,
    environments: value?.environments,
    isLoading: loading,
    error,
    refresh,
  };
};
