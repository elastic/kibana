/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { AGENTIC_INVESTIGATIONS_API_VERSION } from '../../../common/constants';
import { INVESTIGATION_TEAM_URL } from '../../../common/investigations/constants';
import { setInvestigationTeamRequestSchema } from '../../../common/investigations/team_change';
import { assignConversationRequestParamsSchema } from '../../../common/assignments/assignment';
import { INVESTIGATIONS_API_PRIVILEGE_MANAGE } from '../constants';
import type { InvestigationRouteDependencies } from '../types';
import { handleInvestigationRouteError } from './handle_route_error';

export const registerSetInvestigationTeamRoute = ({
  router,
  logger,
  getInvestigationsQueryService,
  getInvestigationStatusService,
}: InvestigationRouteDependencies) => {
  router.versioned
    .put({
      path: INVESTIGATION_TEAM_URL,
      access: 'internal',
      security: { authz: { requiredPrivileges: [INVESTIGATIONS_API_PRIVILEGE_MANAGE] } },
      summary: 'Set or clear the owning team of one investigation',
    })
    .addVersion(
      {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        validate: {
          request: {
            params: buildRouteValidationWithZod(assignConversationRequestParamsSchema),
            body: buildRouteValidationWithZod(setInvestigationTeamRequestSchema),
          },
        },
      },
      async (_context, request, response) => {
        try {
          const body = await getInvestigationStatusService!().setTeam(
            request,
            request.params.id,
            request.body
          );
          getInvestigationsQueryService().invalidateCandidates();
          return response.ok({ body });
        } catch (error) {
          return handleInvestigationRouteError(error, response, logger);
        }
      }
    );
};
