/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { API_VERSIONS, EVALS_SCORES_REFRESH_URL, INTERNAL_API_ACCESS } from '@kbn/evals-common';
import { EVALS_API_PRIVILEGES } from '../../../common';
import type { RouteDependencies } from '../register_routes';

/** Registers the route that makes scores ingested with `refresh=false` searchable. */
export const registerRefreshScoresRoute = ({ router, logger }: RouteDependencies): void => {
  router.versioned
    .post({
      path: EVALS_SCORES_REFRESH_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.manage] },
      },
      summary: 'Refresh evaluation scores',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: false,
      },
      async (context, _request, response) => {
        try {
          const { evaluationScoreService } = await context.evals;
          await evaluationScoreService.refresh();
          return response.ok();
        } catch (error) {
          logger.error(`Failed to refresh evaluation scores: ${error}`);
          return response.customError({
            statusCode: 500,
            body: { message: error instanceof Error ? error.message : String(error) },
          });
        }
      }
    );
};
