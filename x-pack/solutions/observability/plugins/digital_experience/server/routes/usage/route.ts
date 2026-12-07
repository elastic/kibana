/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { ApplicationUsageResponse } from '../../../common/types/usage';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import {
  filteredTimeRangeShape,
  isStartBeforeEnd,
  serviceNameParam,
  START_AFTER_END_ISSUE,
} from '../params';
import { getSummariesReach } from '../../services/sessions/summaries_reach';
import { getOtelUsage } from './otel/get_otel_usage';

export const APPLICATION_USAGE_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/usage';

/** The usage route, keyed by its endpoint; `plugin.ts` registers it. */
export const usageRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_USAGE_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({
          ...filteredTimeRangeShape(),
          // The countries and the vitals of each breakdown row, which only the Overview shows.
          withSegments: z.stringbool().optional(),
        })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async (resources): Promise<ApplicationUsageResponse> => {
    const { withSegments } = resources.params.query;
    const [search, summaries] = await Promise.all([
      toApplicationSearch(resources),
      // Only the Overview reads the breakdowns' segments, and can read them from the summaries.
      withSegments
        ? resources
            .getSessionsServices()
            .then(({ taskManager }) => getSummariesReach(taskManager, resources.logger))
        : null,
    ]);
    return getOtelUsage({ ...search, withSegments, summaries });
  },
});
