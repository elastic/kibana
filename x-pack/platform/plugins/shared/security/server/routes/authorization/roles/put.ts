/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AuthzDisabled } from '@kbn/core-security-server';
import { boundedString, z } from '@kbn/zod';

import { roleGrantsSubFeaturePrivileges } from './lib';
import { getPutPayloadSchema, transformPutPayloadToElasticsearchRole } from './model';
import type { RouteDefinitionParams } from '../..';
import { API_VERSIONS, MAX_NAME_LENGTH } from '../../../../common/constants';
import { wrapIntoCustomErrorResponse } from '../../../errors';
import { validateKibanaPrivileges } from '../../../lib';
import { createLicensedRouteHandler } from '../../licensed_route_handler';
import { booleanSchema, jsonFromString } from '../../schemas';

export function definePutRolesRoutes({
  router,
  authz,
  getFeatures,
  getFeatureUsageService,
}: RouteDefinitionParams) {
  router.versioned
    .put({
      path: '/api/security/role/{name}',
      spaceIsolated: false,
      access: 'public',
      summary: `Create or update a role`,
      description:
        'Create a new Kibana role or update the attributes of an existing role. Kibana roles are stored in the Elasticsearch native realm.',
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
            requestBody: {
              content: {
                'application/json': {
                  examples: {
                    createOrUpdateRoleRequest: {
                      value: {
                        description: 'My custom Kibana role.',
                        elasticsearch: {
                          cluster: ['monitor'],
                          indices: [{ names: ['logs-*'], privileges: ['read'] }],
                        },
                        kibana: [{ spaces: ['default'], base: ['read'], feature: {} }],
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
                name: boundedString({
                  minLength: 1,
                  maxLength: MAX_NAME_LENGTH,
                }).describe('The role name.'),
              })
            ),
            query: jsonFromString(
              z.strictObject({
                createOnly: booleanSchema
                  .optional()
                  .default(false)
                  .describe('When true, a role is not overwritten if it already exists.'),
              })
            ).prefault({}),
            body: getPutPayloadSchema(() => {
              const privileges = authz.privileges.get();
              return {
                global: Object.keys(privileges.global),
                space: Object.keys(privileges.space),
              };
            }),
          },
          response: {
            204: {
              description: 'Indicates a successful call.',
            },
          },
        },
      },
      createLicensedRouteHandler(async (context, request, response) => {
        const { name } = request.params;
        const { createOnly } = request.query;
        try {
          const esClient = (await context.core).elasticsearch.client;

          const [features, rawRoles] = await Promise.all([
            getFeatures(),
            esClient.asCurrentUser.security.getRole(
              { name: request.params.name },
              { ignore: [404] }
            ),
          ]);

          const { validationErrors } = validateKibanaPrivileges(features, request.body.kibana);

          if (validationErrors.length) {
            return response.badRequest({
              body: {
                message: `Role cannot be updated due to validation errors: ${JSON.stringify(
                  validationErrors
                )}`,
              },
            });
          }

          if (createOnly && !!rawRoles[name]) {
            return response.conflict({
              body: {
                message: `Role already exists and cannot be created: ${name}`,
              },
            });
          }

          const body = transformPutPayloadToElasticsearchRole(
            request.body,
            authz.applicationName,
            rawRoles[name] ? rawRoles[name].applications : []
          );

          await esClient.asCurrentUser.security.putRole({
            name: request.params.name,
            ...body,
          });

          if (roleGrantsSubFeaturePrivileges(features, request.body)) {
            getFeatureUsageService().recordSubFeaturePrivilegeUsage();
          }

          return response.noContent();
        } catch (error) {
          return response.customError(wrapIntoCustomErrorResponse(error));
        }
      })
    );
}
