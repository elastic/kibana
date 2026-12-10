/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RecommendedSource } from '@kbn/nightshift-sources-plugin/public';
import type { QueryFunctionContext } from '@kbn/react-query';
import { useQuery } from '@kbn/react-query';
import { useMemo } from 'react';
import { useKibana } from '../../hooks/use_kibana';
import { useOwnershipServices, useOwnershipTeams } from '../ownership/use_ownership_api';
import { SOURCES_QUERY_KEY } from '../query_keys';
import {
  teamSourceRecommendations,
  type TeamRecommendedSource,
} from './team_source_recommendations';
import { useFetchSources } from './use_fetch_sources';

const RECOMMENDED_SOURCES_QUERY_KEY = [...SOURCES_QUERY_KEY, 'recommended'] as const;

/**
 * The server's recommendations, then one per team covering all the logs of its services (and one
 * for services nobody owns), worked out here from what the ownership pages already hold.
 */
export const useRecommendedSources = () => {
  const { nightshiftSources } = useKibana().services;
  const teams = useOwnershipTeams();
  const services = useOwnershipServices();
  const { data: existing } = useFetchSources({ showErrorToast: false });

  const query = useQuery<RecommendedSource[], Error>({
    queryKey: RECOMMENDED_SOURCES_QUERY_KEY,
    queryFn: async ({ signal }: QueryFunctionContext) => {
      const client = await nightshiftSources.getClient();
      const { recommendations } = await client.fetch(
        'GET /internal/nightshift/sources/_recommendations',
        { signal: signal ?? null }
      );
      return recommendations;
    },
  });

  const data = useMemo<TeamRecommendedSource[] | undefined>(
    () =>
      query.data
        ? [
            ...query.data,
            ...teamSourceRecommendations(
              teams.data?.teams ?? [],
              services.data?.services ?? [],
              existing ?? []
            ),
          ]
        : undefined,
    [query.data, teams.data, services.data, existing]
  );
  return { ...query, data };
};
