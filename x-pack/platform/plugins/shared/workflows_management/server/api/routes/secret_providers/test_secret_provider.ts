/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { secretProviderIdParamsSchema } from '@kbn/secrets-plugin/server';
import type { SecretProvidersRouteDependencies } from './types';
import { SECRET_PROVIDER_TEST_PATH } from '../../../../common/lib/api_constants';
import { toSecretsRouteErrorResponse } from '../secrets/secrets_route_error_response';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { SECRETS_MANAGE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const registerTestSecretProviderRoute = ({
  router,
  getSecretProvidersClient,
}: SecretProvidersRouteDependencies) => {
  router.versioned
    .post({
      path: SECRET_PROVIDER_TEST_PATH,
      access: 'internal',
      security: SECRETS_MANAGE_SECURITY,
      summary: 'Test a secret provider',
      description:
        'Asks the secret manager of the provider whether it accepts the stored credentials. A refusal is a result, not an error.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { params: secretProviderIdParamsSchema } },
      },
      withAvailabilityCheck(
        async (_context, request, response) => {
          try {
            const client = await getSecretProvidersClient(request);
            return response.ok({ body: await client.test(request.params) });
          } catch (error) {
            return toSecretsRouteErrorResponse({ response, error });
          }
        },
        { bootstrapExecutionDataViews: false }
      )
    );
};
