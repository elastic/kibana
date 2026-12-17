/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  API_VERSIONS,
  ALERTZERO_TRAIL_BATCH_URL,
  INTERNAL_API_ACCESS,
  type TrailResolution,
} from '@kbn/alertzero-common';
import { resolveTrail } from '../../trails/resolve_trail';
import type { RouteDependencies } from '../register_routes';
import { withAlertZeroEnabled } from '../with_alertzero_enabled';
import { buildTrailDeps, respondToTrailError, respondUnavailable } from './trail_route_deps';
import { TRAIL_PROPOSALS_REQUIRED_PRIVILEGES, trailIdSchema } from './trail_route_config';

const GetTrailByBatchParams = schema.object({ batch_execution_id: trailIdSchema() });
const GetTrailByBatchQuery = schema.object({ focusAlertId: schema.maybe(trailIdSchema()) });

export const registerGetTrailByBatchRoute = (routeDeps: RouteDependencies): void => {
  const { router, logger } = routeDeps;

  router.versioned
    .get({
      path: ALERTZERO_TRAIL_BATCH_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: {
          requiredPrivileges: TRAIL_PROPOSALS_REQUIRED_PRIVILEGES,
        },
      },
      summary: 'Get the trail of an alert triage batch run',
      description:
        'Resolves one batch run into its trail graph. A run that cannot be resolved is an unavailable resolution with a reason, not an error.',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { params: GetTrailByBatchParams, query: GetTrailByBatchQuery } },
      },
      withAlertZeroEnabled(async (_context, request, response) => {
        try {
          const built = await buildTrailDeps(routeDeps, request);
          if (!built.ok) return respondUnavailable(response, built.message);

          const { batch_execution_id: batchExecutionId } = request.params;
          const { focusAlertId } = request.query;
          const body: TrailResolution = await resolveTrail(
            { batchExecutionId, focusAlertId },
            built.deps
          );
          return response.ok({ body });
        } catch (error) {
          return respondToTrailError({
            error,
            response,
            logger,
            failureMessage: 'Failed to get the trail',
          });
        }
      })
    );
};
