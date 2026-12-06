/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';

import { updateConnectionBodySchema } from './schemas';
import type { RouteDefinitionParams } from '..';
import { OAUTH_MAX_STRING_FIELD_LENGTH } from '../../../common/oauth/constants';
import { wrapIntoCustomErrorResponse } from '../../errors';
import { createLicensedRouteHandler } from '../licensed_route_handler';

export function defineUpdateOAuthConnectionRoute({
  router,
  getAuthenticationService,
}: RouteDefinitionParams) {
  router.patch(
    {
      path: '/internal/security/oauth/clients/{client_id}/connections/{connection_id}',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route delegates authorization to the upstream UIAM service via the forwarded access token',
        },
      },
      validate: {
        params: z.strictObject({
          client_id: z.string().min(1).max(OAUTH_MAX_STRING_FIELD_LENGTH),
          connection_id: z.string().min(1).max(OAUTH_MAX_STRING_FIELD_LENGTH),
        }),
        body: updateConnectionBodySchema,
      },
      options: {
        access: 'internal',
      },
    },
    createLicensedRouteHandler(async (context, request, response) => {
      try {
        const { oauth } = getAuthenticationService();
        if (!oauth) {
          return response.notFound({
            body: { message: 'OAuth management is not available: UIAM is not configured' },
          });
        }

        const result = await oauth.updateConnection(
          request,
          request.params.client_id,
          request.params.connection_id,
          request.body
        );
        if (!result) {
          return response.notFound({
            body: {
              message: 'OAuth management is not available: security features are disabled',
            },
          });
        }

        return response.ok({ body: result });
      } catch (error) {
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
    })
  );
}
