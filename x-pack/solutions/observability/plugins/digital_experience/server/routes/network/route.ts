/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getHostCoverage } from './otel/get_host_coverage';
import type { HostTraceCoverage, ApplicationNetworkResponse } from '../../../common/types/network';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  networkApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { getBackendTraceIndices } from '../../lib/otel/backend_spans';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getOtelNetwork } from './otel/get_otel_network';

export const APPLICATION_NETWORK_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/network';

/** The Network tab's route, keyed by its endpoint; `plugin.ts` registers it. */
export const networkRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_NETWORK_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: networkApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationNetworkResponse> => {
    const { context, logger, plugins } = resources;
    return getOtelNetwork({
      ...(await toApplicationSearch(resources)),
      facets: resources.params.query.networkFacets,
      logger,
      getBackendIndices: async () => {
        const { savedObjects } = await context.core;
        return getBackendTraceIndices(plugins.apmDataAccess, savedObjects.client);
      },
    });
  },
});

export const networkCoverageRouteRepository = createDigitalExperienceServerRoute({
  endpoint: 'GET /internal/digital_experience/applications/{serviceName}/network/coverage',
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: networkApplicationTabRouteParams,
  handler: async (resources): Promise<HostTraceCoverage[]> => {
    const { savedObjects } = await resources.context.core;
    return getHostCoverage(
      {
        ...(await toApplicationSearch(resources)),
        facets: resources.params.query.networkFacets,
      },
      await getBackendTraceIndices(resources.plugins.apmDataAccess, savedObjects.client),
      resources.logger
    );
  },
});
