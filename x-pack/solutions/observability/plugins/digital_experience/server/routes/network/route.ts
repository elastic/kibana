/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationNetworkResponse } from '../../../common/types/network';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  applicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { addRemoteClusters } from '../../../common/indices';
import { getApmTransactionIndices, getBackendTraceIndices } from '../../lib/otel/backend_spans';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getOtelNetwork } from './otel/get_otel_network';

export const APPLICATION_NETWORK_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/network';

/** The Network tab's route, keyed by its endpoint; `plugin.ts` registers it. */
export const networkRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_NETWORK_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: applicationTabRouteParams,
  handler: async (resources): Promise<ApplicationNetworkResponse> => {
    const { context, logger, plugins } = resources;
    const search = await toApplicationSearch(resources);
    // What APM is configured to read, once each: the transaction and span indices the spans are
    // counted in, and the transaction ones alone, which decide whether APM can open a trace.
    let backendIndices: Promise<string> | undefined;
    const getBackendTracesIndices = () => {
      backendIndices ??= context.core.then(({ savedObjects }) =>
        getBackendTraceIndices(plugins.apmDataAccess, savedObjects.client)
      );
      return backendIndices;
    };
    let apmIndices: Promise<string> | undefined;
    const getApmIndices = () => {
      apmIndices ??= context.core.then(({ savedObjects }) =>
        getApmTransactionIndices(plugins.apmDataAccess, savedObjects.client)
      );
      return apmIndices;
    };
    return getOtelNetwork({
      ...search,
      logger,
      // The backend spans of a request found on a remote cluster are on that cluster.
      getBackendIndices: async () =>
        addRemoteClusters(await getBackendTracesIndices(), search.indices.remoteClusters),
      getApmIndices,
    });
  },
});
