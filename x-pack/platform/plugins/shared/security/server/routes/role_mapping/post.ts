/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { displayName, z } from '@kbn/zod';

import type { RouteDefinitionParams } from '..';
import { wrapError } from '../../errors';
import { createLicensedRouteHandler } from '../licensed_route_handler';

export function defineRoleMappingPostRoutes({ router }: RouteDefinitionParams) {
  router.post(
    {
      path: '/internal/security/role_mapping/{name}',
      security: {
        authz: {
          enabled: false,
          reason: `This route delegates authorization to Core's scoped ES cluster client`,
        },
      },
      validate: {
        params: z.strictObject({
          name: displayName.warn({ label: 'security.role_mapping.name' }),
        }),
        body: z.strictObject({
          roles: z
            .array(displayName.warn({ label: 'security.role_mapping.roles' }))
            .max(100)
            .default([]),
          role_templates: z
            .array(
              z.strictObject({
                // Not validating `template` because the ES API currently accepts invalid payloads here.
                // We allow this as well so that existing mappings can be updated via our Role Management UI
                template: z.unknown().nonoptional(),
                format: z.enum(['string', 'json']).optional(),
              })
            )
            .max(100)
            .default([]),
          enabled: z.preprocess(
            (value) =>
              typeof value === 'string' && ['true', 'false'].includes(value.toLowerCase())
                ? value.toLowerCase() === 'true'
                : value,
            z.boolean()
          ),
          // Also lax on validation here because the real rules get quite complex,
          // and keeping this in sync (and testable!) with ES could prove problematic.
          // We do not interpret any of these rules within this route handler;
          // they are simply passed to ES for processing.
          rules: z.looseObject({}).default({}),
          metadata: z.looseObject({}).default({}),
        }),
      },
    },
    createLicensedRouteHandler(async (context, request, response) => {
      try {
        const esClient = (await context.core).elasticsearch.client;
        const saveResponse = await esClient.asCurrentUser.security.putRoleMapping({
          name: request.params.name,
          // @ts-expect-error type mismatch on role_templates
          body: request.body,
        });
        return response.ok({ body: saveResponse });
      } catch (error) {
        const wrappedError = wrapError(error);
        return response.customError({
          body: wrappedError,
          statusCode: wrappedError.output.statusCode,
        });
      }
    })
  );
}
