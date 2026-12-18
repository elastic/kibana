/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAbortableAsync } from '@kbn/react-hooks';
import type { MobileSessionDetailResponse } from '../../../../common/mobile/sessions';
import { useApiClient } from '../../../hooks/use_api_client';
import { isNotFoundError } from '../../../utils/is_not_found_error';

export interface MobileSessionDetailState {
  detail: MobileSessionDetailResponse | undefined;
  isLoading: boolean;
  isNotFound: boolean;
  error: Error | undefined;
  refresh: () => void;
}

export const useMobileSession = (
  serviceName: string,
  sessionId: string,
  cluster?: string
): MobileSessionDetailState => {
  const apiClient = useApiClient();

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/mobile_applications/{serviceName}/sessions/{sessionId}',
        {
          signal,
          params: {
            path: { serviceName, sessionId },
            query: cluster ? { cluster } : {},
          },
        }
      ),
    [apiClient, serviceName, sessionId, cluster],
    { unsetValueOnError: true }
  );

  const isLoading = loading || (!value && !error);
  const notFound = !loading && Boolean(error) && isNotFoundError(error);

  return {
    detail: value,
    isLoading,
    isNotFound: notFound,
    error: loading || notFound ? undefined : error,
    refresh,
  };
};
