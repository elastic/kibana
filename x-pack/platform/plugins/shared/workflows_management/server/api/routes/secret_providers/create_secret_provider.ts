/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSecretProviderBodySchema } from '@kbn/secrets-plugin/server';
import type { SecretProvidersRouteDependencies } from './types';
import { SECRET_PROVIDERS_PATH } from '../../../../common/lib/api_constants';
import { toSecretsRouteErrorResponse } from '../secrets/secrets_route_error_response';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { SECRETS_MANAGE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const registerCreateSecretProviderRoute = ({
  router,
  getSecretProvidersClient,
}: SecretProvidersRouteDependencies) => {
  router.versioned
    .post({
      path: SECRET_PROVIDERS_PATH,
      access: 'internal',
      security: SECRETS_MANAGE_SECURITY,
      summary: 'Create a secret provider',
      description:
        'Stores a secret provider in the space, with its credentials encrypted. The response does not include the credentials.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { body: createSecretProviderBodySchema } },
      },
      withAvailabilityCheck(
        async (_context, request, response) => {
          try {
            const client = await getSecretProvidersClient(request);
            return response.created({ body: await client.create(request.body) });
          } catch (error) {
            return toSecretsRouteErrorResponse({ response, error });
          }
        },
        { bootstrapExecutionDataViews: false }
      )
    );
};
