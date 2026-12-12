/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAbortableAsync } from '@kbn/react-hooks';
import type { MobileFilterOptions } from '../../../../common/types/mobile';
import { useApiClient } from '../../../hooks/use_api_client';
import { useMobileFiltersQuery } from './use_mobile_filters_query';

export interface MobileFilterOptionsState {
  /** The last options, kept while new filters load, so the pickers don't empty on each change. */
  options: MobileFilterOptions | undefined;
  isLoading: boolean;
  /** Why the options didn't load, which also clears the last ones: they'd be of other filters. */
  error?: Error;
  refresh: () => void;
}

/** The values of each mobile filter with their sessions, over the URL's filters and range. */
export const useMobileFilterOptions = (serviceName: string): MobileFilterOptionsState => {
  const apiClient = useApiClient();
  const { toQuery } = useMobileFiltersQuery();

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/filter_options',
        { signal, params: { path: { serviceName }, query: toQuery() } }
      ),
    [apiClient, serviceName, toQuery],
    { unsetValueOnError: true }
  );
  return { options: value?.options, isLoading: loading, error, refresh };
};
