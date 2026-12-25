/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseQueryOptions, UseQueryResult } from '@kbn/react-query';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import { useQuery } from '@kbn/react-query';
import { EXPORT_PROVIDER_KEY_STATUS_ROUTE } from '../../../../common/endpoint/constants';
import type { ExportProviderKeyStatusResponse } from '../../../../common/endpoint/types';
import { resolvePathVariables } from '../../../common/utils/resolve_path_variables';
import { useHttp } from '../../../common/lib/kibana';

/**
 * Whether the stored key of each of a policy's export providers can be used. Keyed by the policy
 * `version`, which changes on every save, so a saved key, edit or delete refetches it.
 */
export const useGetExportProviderKeyStatus = (
  packagePolicyId: string,
  policyVersion: string | undefined,
  options: Omit<
    UseQueryOptions<ExportProviderKeyStatusResponse, IHttpFetchError>,
    'queryKey' | 'queryFn'
  > = {}
): UseQueryResult<ExportProviderKeyStatusResponse, IHttpFetchError> => {
  const http = useHttp();

  return useQuery<ExportProviderKeyStatusResponse, IHttpFetchError>({
    ...options,
    // The status of another policy version must never show, e.g. "Not usable" for a replaced key
    keepPreviousData: false,
    queryKey: ['get-export-provider-key-status', packagePolicyId, policyVersion],
    queryFn: () =>
      http.get<ExportProviderKeyStatusResponse>(
        resolvePathVariables(EXPORT_PROVIDER_KEY_STATUS_ROUTE, {
          package_policy_id: packagePolicyId,
        }),
        { version: '1' }
      ),
  });
};
