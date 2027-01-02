/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { CoreStart } from '@kbn/core/public';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { queryKeys } from '../../query_keys';
import { retryOnTransientError } from '../../hooks/retry_on_transient_error';
import type { IntegrationPackage } from './group_integrations';

export const FLEET_PACKAGES_PATH = '/api/fleet/epm/packages';
export const FLEET_PUBLIC_API_VERSION = '2023-10-31';
const PACKAGES_STALE_TIME_MS = 5 * 60 * 1000;

interface PackagesResponse {
  items?: IntegrationPackage[];
}

export type SecurityIntegrationsStatus = 'loading' | 'error' | 'noAccess' | 'success';

export interface SecurityIntegrationsResult {
  status: SecurityIntegrationsStatus;
  packages: IntegrationPackage[];
  refetch: () => void;
}

const isForbidden = (error: unknown): boolean => {
  if (!isHttpFetchError(error)) {
    return false;
  }
  const status = error.response?.status;
  // Fleet answers 404 when the plugin is disabled, 403 when the user lacks integrations access.
  return status === 401 || status === 403 || status === 404;
};

/** Fleet's package catalog for the "Add data" integrations, fetched once and grouped by callers. */
export const useSecurityIntegrations = (): SecurityIntegrationsResult => {
  const {
    services: { http, application },
  } = useKibana<CoreStart>();
  const canReadIntegrations = application.capabilities.fleet?.read === true;

  const { data, error, isLoading, refetch } = useQuery({
    queryKey: queryKeys.fleetPackages.list(),
    enabled: canReadIntegrations,
    queryFn: () =>
      http.get<PackagesResponse>(FLEET_PACKAGES_PATH, {
        version: FLEET_PUBLIC_API_VERSION,
        query: { prerelease: false },
      }),
    retry: (failureCount, err) => !isForbidden(err) && retryOnTransientError(failureCount, err),
    staleTime: PACKAGES_STALE_TIME_MS,
  });

  const retry = () => {
    void refetch();
  };

  if (!canReadIntegrations || isForbidden(error)) {
    return { status: 'noAccess', packages: [], refetch: retry };
  }
  if (error) {
    return { status: 'error', packages: [], refetch: retry };
  }
  if (isLoading || !data) {
    return { status: 'loading', packages: [], refetch: retry };
  }
  return {
    status: 'success',
    packages: Array.isArray(data.items) ? data.items : [],
    refetch: retry,
  };
};
