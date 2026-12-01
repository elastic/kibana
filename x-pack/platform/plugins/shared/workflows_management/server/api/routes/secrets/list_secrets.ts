/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecretsListResponse } from '@kbn/secrets';
import { resolveSecretAuthors } from './resolve_secret_authors';
import { toSecretsRouteErrorResponse } from './secrets_route_error_response';
import type { SecretsRouteDependencies } from './types';
import { SECRETS_PATH } from '../../../../common/lib/api_constants';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { SECRETS_LIST_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const registerListSecretsRoute = ({
  router,
  workflowsService,
  logger,
  getSecretsClient,
}: SecretsRouteDependencies) => {
  router.versioned
    .get({
      path: SECRETS_PATH,
      access: 'internal',
      security: SECRETS_LIST_SECURITY,
      summary: 'List the secrets of the space',
      description:
        'Returns the name and description of each secret, never its value, and the profiles of their authors.',
    })
    .addVersion(
      { version: INTERNAL_API_VERSION, validate: false },
      withAvailabilityCheck(
        async (_context, request, response) => {
          try {
            const client = await getSecretsClient(request);
            const secrets = await client.list();
            const authors = await resolveSecretAuthors({ workflowsService, logger }, secrets);
            const body: SecretsListResponse = { secrets, authors };
            return response.ok({ body });
          } catch (error) {
            return toSecretsRouteErrorResponse({ response, error });
          }
        },
        { bootstrapExecutionDataViews: false }
      )
    );
};
