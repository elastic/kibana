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
import { getApdexThreshold } from '../../lib/apdex/apdex_thresholds';
import { getSummariesReachFor } from '../../lib/helpers/get_summaries_reach_for';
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
    const search = await toApplicationSearch(resources);
    // Only the Overview reads the breakdowns' segments, and can read them from the summaries.
    const summaries = withSegments
      ? await getSummariesReachFor({
          indices: search.indices,
          getSessionsServices: resources.getSessionsServices,
          logger: resources.logger,
        })
      : null;
    // Read on every request, so a changed T applies to past data at once.
    const { savedObjects } = await resources.context.core;
    const apdexThreshold = await getApdexThreshold(
      savedObjects.client,
      search.serviceName,
      resources.logger
    );
    return getOtelUsage({ ...search, withSegments, summaries, apdexThreshold });
  },
});
