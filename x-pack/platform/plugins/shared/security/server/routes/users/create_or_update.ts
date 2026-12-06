/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, displayName, z } from '@kbn/zod';

import type { RouteDefinitionParams } from '..';
import { wrapIntoCustomErrorResponse } from '../../errors';
import { createLicensedRouteHandler } from '../licensed_route_handler';

export function defineCreateOrUpdateUserRoutes({ router }: RouteDefinitionParams) {
  router.post(
    {
      path: '/internal/security/users/{username}',
      security: {
        authz: {
          enabled: false,
          reason: `This route delegates authorization to Core's scoped ES cluster client`,
        },
      },
      validate: {
        params: z.strictObject({ username: boundedString({ minLength: 1, maxLength: 1024 }) }),
        body: z.strictObject({
          username: boundedString({ minLength: 1, maxLength: 1024 }),
          password: boundedString
            .warn({ minLength: 1, maxLength: 1024, label: 'security.password' })
            .optional(),
          roles: z
            .array(boundedString.warn({ minLength: 1, maxLength: 1024, label: 'security.role' }))
            .max(100),
          full_name: displayName.warn().nullable().optional(),
          email: boundedString
            .warn({ maxLength: 1024, label: 'security.email' })
            .nullable()
            .optional(),
          metadata: z
            .record(
              boundedString.warn({ maxLength: 1024, label: 'security.userMetadataKey' }),
              z.any()
            )
            .optional(),
          enabled: z.boolean().default(true),
        }),
      },
    },
    createLicensedRouteHandler(async (context, request, response) => {
      try {
        const esClient = (await context.core).elasticsearch.client;
        await esClient.asCurrentUser.security.putUser({
          ...request.body,
          username: request.params.username,
        });

        return response.ok({ body: request.body });
      } catch (error) {
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
    })
  );
}
