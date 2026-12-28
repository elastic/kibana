/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  secretProviderIdParamsSchema,
  updateSecretProviderBodySchema,
} from '@kbn/secrets-plugin/server';
import type { SecretProvidersRouteDependencies } from './types';
import { SECRET_PROVIDER_PATH } from '../../../../common/lib/api_constants';
import { toSecretsRouteErrorResponse } from '../secrets/secrets_route_error_response';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { SECRETS_MANAGE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const registerUpdateSecretProviderRoute = ({
  router,
  getSecretProvidersClient,
}: SecretProvidersRouteDependencies) => {
  router.versioned
    .patch({
      path: SECRET_PROVIDER_PATH,
      access: 'internal',
      security: SECRETS_MANAGE_SECURITY,
      summary: 'Update a secret provider',
      description:
        'Replaces the name, the description, the config or the credentials. The response does not include the credentials.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: {
          request: { params: secretProviderIdParamsSchema, body: updateSecretProviderBodySchema },
        },
      },
      withAvailabilityCheck(
        async (_context, request, response) => {
          try {
            const client = await getSecretProvidersClient(request);
            const { id } = request.params;
            return response.ok({ body: await client.update({ id, ...request.body }) });
          } catch (error) {
            return toSecretsRouteErrorResponse({ response, error });
          }
        },
        { bootstrapExecutionDataViews: false }
      )
    );
};
