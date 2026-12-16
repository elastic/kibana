/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAbortableAsync } from '@kbn/react-hooks';
import { DEFAULT_APDEX_THRESHOLD_MS, type ApdexThreshold } from '../../../../common/apdex';
import { useApiClient } from '../../../hooks/use_api_client';

export const DEFAULT_APDEX_THRESHOLD: ApdexThreshold = {
  thresholdMs: DEFAULT_APDEX_THRESHOLD_MS,
  isDefault: true,
};

/** The application's Apdex threshold T; the default until it is read, or if it can't be. */
export const useApdexThreshold = (serviceName: string): ApdexThreshold => {
  const apiClient = useApiClient();
  const { value } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/apdex_threshold', {
        signal,
        params: { path: { serviceName } },
      }),
    [apiClient, serviceName]
  );
  return value ?? DEFAULT_APDEX_THRESHOLD;
};
