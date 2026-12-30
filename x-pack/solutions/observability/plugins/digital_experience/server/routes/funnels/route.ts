/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationFunnelResponse } from '../../../common/funnels';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getFunnel } from './get_funnel';
import { funnelRouteParams } from './params';

export const APPLICATION_FUNNEL_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/funnels/results';

const funnelRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_FUNNEL_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: funnelRouteParams,
  handler: async (resources): Promise<ApplicationFunnelResponse> => {
    const {
      params: { path, query, body },
    } = resources;
    const { maxIdentities, ...definition } = body;
    return getFunnel(
      await toApplicationSearch({ ...resources, params: { path, query } }),
      definition,
      { maxIdentities }
    );
  },
});

export const funnelsRouteRepository = {
  ...funnelRoute,
};
