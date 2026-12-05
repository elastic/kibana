/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  API_VERSIONS,
  ALERTZERO_TRAILS_SUMMARY_URL,
  INTERNAL_API_ACCESS,
  type TrailSummary,
} from '@kbn/alertzero-common';
import { getTrailSummary } from '../../trails/trail_summary';
import type { RouteDependencies } from '../register_routes';
import { withAlertZeroEnabled } from '../with_alertzero_enabled';
import { buildTrailSummaryDeps, respondToTrailError, respondUnavailable } from './trail_route_deps';
import { TRAIL_PROPOSALS_REQUIRED_PRIVILEGES, trailRangeSchema } from './trail_route_config';

const GetTrailSummaryQuery = schema.object({ range: trailRangeSchema });

export const registerGetTrailSummaryRoute = (routeDeps: RouteDependencies): void => {
  const { router, logger } = routeDeps;

  router.versioned
    .get({
      path: ALERTZERO_TRAILS_SUMMARY_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: {
          requiredPrivileges: TRAIL_PROPOSALS_REQUIRED_PRIVILEGES,
        },
      },
      summary: 'Get the alert triage outcome counts',
      description:
        'Returns the alerts triaged in the range per outcome, and the proposals still awaiting a decision.',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { query: GetTrailSummaryQuery } },
      },
      withAlertZeroEnabled(async (_context, request, response) => {
        try {
          const built = buildTrailSummaryDeps(routeDeps, request);
          if (!built.ok) return respondUnavailable(response, built.message);

          const body: TrailSummary = await getTrailSummary(request.query, built.deps);
          return response.ok({ body });
        } catch (error) {
          return respondToTrailError({
            error,
            response,
            logger,
            failureMessage: 'Failed to get the trail summary',
          });
        }
      })
    );
};
