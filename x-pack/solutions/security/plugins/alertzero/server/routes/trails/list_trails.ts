/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  API_VERSIONS,
  ALERTZERO_TRAILS_URL,
  INTERNAL_API_ACCESS,
  type TrailListResponse,
} from '@kbn/alertzero-common';
import { listTrails } from '../../trails/list_trails';
import { listTrailsByVerdict } from '../../trails/list_trails_by_verdict';
import type { RouteDependencies } from '../register_routes';
import { withAlertZeroEnabled } from '../with_alertzero_enabled';
import { buildListTrailsDeps, respondToTrailError, respondUnavailable } from './trail_route_deps';
import {
  TRAIL_LIST_REQUIRED_PRIVILEGES,
  trailPageSchema,
  trailPerPageSchema,
  trailRangeSchema,
  trailVerdictSchema,
} from './trail_route_config';

const ListTrailsQuery = schema.object({
  range: trailRangeSchema,
  verdict: schema.maybe(trailVerdictSchema),
  page: trailPageSchema,
  perPage: trailPerPageSchema,
});

export const registerListTrailsRoute = (routeDeps: RouteDependencies): void => {
  const { router, logger } = routeDeps;

  router.versioned
    .get({
      path: ALERTZERO_TRAILS_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: {
          requiredPrivileges: TRAIL_LIST_REQUIRED_PRIVILEGES,
        },
      },
      summary: 'List alert triage trails',
      description:
        'Returns the alert triage batch runs started in the range, newest first, one row per run. With a verdict, only the runs of that group among the newest runs of the range.',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { query: ListTrailsQuery } },
      },
      withAlertZeroEnabled(async (_context, request, response) => {
        try {
          const built = buildListTrailsDeps(routeDeps, request);
          if (!built.ok) return respondUnavailable(response, built.message);

          const { verdict, ...query } = request.query;
          const body: TrailListResponse =
            verdict === undefined
              ? await listTrails(query, built.deps)
              : await listTrailsByVerdict({ ...query, verdict }, built.deps);
          return response.ok({ body });
        } catch (error) {
          return respondToTrailError({
            error,
            response,
            logger,
            failureMessage: 'Failed to list trails',
          });
        }
      })
    );
};
