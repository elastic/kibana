/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_SERVICES_URL,
} from './shared_investigations_api';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';

interface InvestigationServicesResponse {
  services: Array<{ service: string; count: number }>;
}

/** Services investigations concern, with how many investigations each has. */
export const useFetchInvestigationServices = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const { http, agenticInvestigations } = useKibana().services;
  const { data, isLoading } = useQuery({
    queryKey: [...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY, 'services'],
    enabled: enabled && agenticInvestigations != null,
    queryFn: ({ signal }) =>
      http.get<InvestigationServicesResponse>(SHARED_INVESTIGATIONS_SERVICES_URL, {
        version: SHARED_INVESTIGATIONS_API_VERSION,
        signal,
      }),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  return { services: data?.services ?? [], isLoading };
};
