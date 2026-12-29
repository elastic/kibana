/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AuthzDisabled } from '@kbn/core-security-server';
import { boundedString, z } from '@kbn/zod';

import { queryRoleByName } from './lib';
import { roleResponseSchema } from './model';
import type { RouteDefinitionParams } from '../..';
import { API_VERSIONS } from '../../../../common/constants';
import { transformElasticsearchRoleToRole } from '../../../authorization';
import { wrapIntoCustomErrorResponse } from '../../../errors';
import { createLicensedRouteHandler } from '../../licensed_route_handler';
import { booleanSchema, jsonFromString } from '../../schemas';

export function defineGetRolesRoutes({
  router,
  authz,
  getFeatures,
  subFeaturePrivilegeIterator,
  logger,
  buildFlavor,
}: RouteDefinitionParams) {
  router.versioned
    .get({
      path: '/api/security/role/{name}',
      spaceIsolated: false,
      access: 'public',
      summary: `Get a role`,
      description: 'Retrieve a Kibana role by its name.',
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
        options: {
          oasOperationObject: () => ({
            responses: {
              200: {
                content: {
                  'application/json': {
                    examples: {
                      getRoleResponse: {
                        value: {
                          name: 'my_kibana_role',
                          description: 'My custom Kibana role.',
                          elasticsearch: {
                            cluster: ['monitor'],
                            indices: [{ names: ['logs-*'], privileges: ['read'] }],
                            run_as: [],
                          },
                          kibana: [{ spaces: ['default'], base: ['read'], feature: {} }],
                          metadata: {},
                          transient_metadata: { enabled: true },
                          _unrecognized_applications: [],
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
        validate: {
          request: {
            params: jsonFromString(
              z.strictObject({
                name: boundedString
                  .warn({
                    minLength: 1,
                    maxLength: 1024,
                    label: 'security.get_role.name',
                  })
                  .describe('The role name.'),
              })
            ),
            query: jsonFromString(
              z.strictObject({
                replaceDeprecatedPrivileges: booleanSchema
                  .optional()
                  .describe(
                    'If `true` and the response contains any privileges that are associated with deprecated features, they are omitted in favor of details about the appropriate replacement feature privileges.'
                  ),
              })
            ).optional(),
          },
          response: {
            200: {
              body: () => roleResponseSchema,
              description: 'Indicates a successful call.',
            },
          },
        },
      },
      createLicensedRouteHandler(async (context, request, response) => {
        try {
          const esClient = (await context.core).elasticsearch.client;

          const [features, elasticsearchRoles] = await Promise.all([
            getFeatures(),
            buildFlavor === 'serverless'
              ? queryRoleByName(esClient.asCurrentUser, request.params.name)
              : esClient.asCurrentUser.security.getRole({ name: request.params.name }),
          ]);

          const elasticsearchRole = elasticsearchRoles[request.params.name];

          if (elasticsearchRole) {
            return response.ok({
              body: transformElasticsearchRoleToRole({
                features,
                subFeaturePrivilegeIterator,
                // @ts-expect-error `SecurityIndicesPrivileges.names` expected to be `string[]`
                elasticsearchRole,
                name: request.params.name,
                application: authz.applicationName,
                logger,
                replaceDeprecatedKibanaPrivileges:
                  request.query?.replaceDeprecatedPrivileges ?? false,
              }),
            });
          }

          return response.notFound();
        } catch (error) {
          return response.customError(wrapIntoCustomErrorResponse(error));
        }
      })
    );
}
