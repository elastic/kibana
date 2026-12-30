/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationAttributesResponse } from '../../../common/attributes';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  attributesApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getAttributes } from './get_attributes';

export const APPLICATION_ATTRIBUTES_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/attributes';

/**
 * The attributes the application sets with EDOT Browser's `setAttributes()` and `setUser()`, with
 * their most frequent values, for the filters, breakdowns and funnel counts that choose among them.
 */
const attributesRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_ATTRIBUTES_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: attributesApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationAttributesResponse> => {
    const { size, values } = resources.params.query;
    return getAttributes({ ...(await toApplicationSearch(resources)), size, valueSize: values });
  },
});

/** The attributes route, keyed by its endpoint; `plugin.ts` registers it. */
export const attributesRouteRepository = {
  ...attributesRoute,
};
