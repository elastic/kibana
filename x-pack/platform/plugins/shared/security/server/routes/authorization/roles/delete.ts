/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AuthzDisabled } from '@kbn/core-security-server';
import { boundedString, z } from '@kbn/zod';

import type { RouteDefinitionParams } from '../..';
import { API_VERSIONS } from '../../../../common/constants';
import { wrapIntoCustomErrorResponse } from '../../../errors';
import { createLicensedRouteHandler } from '../../licensed_route_handler';
import { jsonFromString } from '../../schemas';

export function defineDeleteRolesRoutes({ router }: RouteDefinitionParams) {
  router.versioned
    .delete({
      path: '/api/security/role/{name}',
      spaceIsolated: false,
      access: 'public',
      summary: `Delete a role`,
      description: 'Delete a Kibana role by its name.',
      options: {
        tags: ['oas-tag:roles'],
      },
      security: {
        authz: AuthzDisabled.delegateToESClient,
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.roles.public.v1,
        validate: {
          request: {
            params: jsonFromString(
              z.strictObject({
                name: boundedString
                  .warn({
                    minLength: 1,
                    maxLength: 1024,
                    label: 'security.delete_role.name',
                  })
                  .describe('The role name.'),
              })
            ),
          },
          response: {
            204: {
              description: 'Indicates a successful call.',
            },
          },
        },
      },
      createLicensedRouteHandler(async (context, request, response) => {
        try {
          const esClient = (await context.core).elasticsearch.client;
          await esClient.asCurrentUser.security.deleteRole({
            name: request.params.name,
          });

          return response.noContent();
        } catch (error) {
          return response.customError(wrapIntoCustomErrorResponse(error));
        }
      })
    );
}
