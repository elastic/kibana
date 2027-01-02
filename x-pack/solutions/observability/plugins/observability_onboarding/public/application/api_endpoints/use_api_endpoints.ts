/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiIconType } from '@elastic/eui/src/components/icon/icon';
import { useMemo } from 'react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  IS_MANAGED_OTLP_SERVICE_PRW_ENDPOINT_ENABLED,
  IS_VENDOR_ENDPOINTS_ENABLED,
} from '../../../common/feature_flags';
import { FETCH_STATUS, isPending, useFetcher } from '../../hooks/use_fetcher';
import { useManagedOtlpServiceAvailability } from '../shared/use_managed_otlp_service_availability';
import type { SupportedLogo } from '../shared/logo_icon';
import type { ApiEndpointId } from '../../../common/api_endpoints';
import type { ObservabilityOnboardingAppServices } from '../..';
import {
  API_ENDPOINTS,
  getManagedBulkUrl,
  getVendorEndpoints,
  type ApiEndpointContext,
} from './endpoints_config';

export interface ResolvedApiEndpoint {
  id: ApiEndpointId;
  label: string;
  logo?: SupportedLogo;
  euiIconType?: EuiIconType;
  url?: string;
  usesManagedInput: boolean;
  fieldLabel?: string;
  darkLogo?: SupportedLogo;
}

export function useApiEndpoints(): {
  endpoints: ResolvedApiEndpoint[];
  managedBulkUrl?: string;
  isLoading: boolean;
  isError: boolean;
  isForbidden: boolean;
} {
  const {
    services: {
      context: { isServerless },
      featureFlags,
    },
  } = useKibana<ObservabilityOnboardingAppServices>();
  const isManagedOtlpServiceAvailable = useManagedOtlpServiceAvailability();
  const managedOtlpPrwEndpointEnabled = featureFlags.useBooleanValue(
    IS_MANAGED_OTLP_SERVICE_PRW_ENDPOINT_ENABLED,
    false
  );
  const vendorEndpointsEnabled = featureFlags.useBooleanValue(IS_VENDOR_ENDPOINTS_ENABLED, false);

  const { data, status, error } = useFetcher(
    (callApi) => callApi('GET /internal/observability_onboarding/api_endpoints'),
    [],
    { showToastOnError: false }
  );
  const isForbidden = error?.response?.status === 403;

  const { endpoints, managedBulkUrl } = useMemo(() => {
    const endpointContext: ApiEndpointContext = {
      elasticsearchUrl: data?.elasticsearchUrl || undefined,
      managedOtlpServiceUrl: data?.managedOtlpServiceUrl || undefined,
      isManagedOtlpServiceAvailable,
      isServerless,
      managedOtlpPrwEndpointEnabled,
      vendorEndpointsEnabled,
    };

    return {
      endpoints: [
        ...API_ENDPOINTS.map((definition) => ({
          id: definition.id,
          label: definition.label,
          logo: definition.logo,
          euiIconType: definition.euiIconType,
          url: definition.getUrl(endpointContext),
          usesManagedInput: definition.usesManagedInput(endpointContext),
        })),
        ...getVendorEndpoints(endpointContext).map(({ cardTitle, ...vendor }) => ({
          ...vendor,
          label: cardTitle,
          usesManagedInput: true,
        })),
      ],
      managedBulkUrl: getManagedBulkUrl(endpointContext),
    };
  }, [
    data?.elasticsearchUrl,
    data?.managedOtlpServiceUrl,
    isManagedOtlpServiceAvailable,
    isServerless,
    managedOtlpPrwEndpointEnabled,
    vendorEndpointsEnabled,
  ]);

  return {
    endpoints,
    managedBulkUrl,
    isLoading: isPending(status),
    isError: status === FETCH_STATUS.FAILURE && !isForbidden,
    isForbidden,
  };
}
