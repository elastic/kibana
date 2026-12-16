/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { AGENTIC_INVESTIGATIONS_API_VERSION } from '../../../common/constants';
import { INVESTIGATION_RETRY_URL } from '../../../common/investigations/constants';
import { investigationIdParamsSchema } from '../../../common/investigations/investigation';
import { INVESTIGATIONS_API_PRIVILEGE_MANAGE } from '../constants';
import type { InvestigationRouteDependencies } from '../types';
import { handleInvestigationRouteError } from './handle_route_error';

export const registerRetryInvestigationRoute = ({
  router,
  logger,
  getInvestigationRetryService,
}: InvestigationRouteDependencies) => {
  router.versioned
    .post({
      path: INVESTIGATION_RETRY_URL,
      access: 'internal',
      security: { authz: { requiredPrivileges: [INVESTIGATIONS_API_PRIVILEGE_MANAGE] } },
      summary: 'Retry a failed or incomplete investigation',
    })
    .addVersion(
      {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        validate: {
          request: { params: buildRouteValidationWithZod(investigationIdParamsSchema) },
        },
      },
      async (_context, request, response) => {
        try {
          const result = await getInvestigationRetryService().retry(request, request.params.id);
          return response.ok({ body: result });
        } catch (error) {
          return handleInvestigationRouteError(error, response, logger);
        }
      }
    );
};
