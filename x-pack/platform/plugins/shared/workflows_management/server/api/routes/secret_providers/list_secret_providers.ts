/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecretProvidersListResponse } from '@kbn/secrets';
import type { SecretProvidersRouteDependencies } from './types';
import { SECRET_PROVIDERS_PATH } from '../../../../common/lib/api_constants';
import { toSecretsRouteErrorResponse } from '../secrets/secrets_route_error_response';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { SECRETS_MANAGE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const registerListSecretProvidersRoute = ({
  router,
  getSecretProvidersClient,
}: SecretProvidersRouteDependencies) => {
  router.versioned
    .get({
      path: SECRET_PROVIDERS_PATH,
      access: 'internal',
      security: SECRETS_MANAGE_SECURITY,
      summary: 'List the secret providers of the space',
      description: 'Returns each secret provider with its config, never its credentials.',
    })
    .addVersion(
      { version: INTERNAL_API_VERSION, validate: false },
      withAvailabilityCheck(
        async (_context, request, response) => {
          try {
            const client = await getSecretProvidersClient(request);
            const body: SecretProvidersListResponse = { providers: await client.list() };
            return response.ok({ body });
          } catch (error) {
            return toSecretsRouteErrorResponse({ response, error });
          }
        },
        { bootstrapExecutionDataViews: false }
      )
    );
};
