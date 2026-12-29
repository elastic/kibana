/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';

import type { RouteDefinitionParams } from '../..';
import { createLicensedRouteHandler } from '../../licensed_route_handler';
import { jsonFromString } from '../../schemas';

export function defineGetPrivilegesRoutes({ router, authz }: RouteDefinitionParams) {
  router.get(
    {
      path: '/api/security/privileges',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because it returns only the global list of Kibana privileges',
        },
      },
      validate: {
        query: jsonFromString(
          z.strictObject({
            includeActions: z.enum(['true', 'false']).optional(),
            respectLicenseLevel: z.enum(['true', 'false']).optional(),
          })
        ).prefault({}),
      },
      options: { access: 'public' },
    },
    createLicensedRouteHandler((context, request, response) => {
      const respectLicenseLevel = request.query.respectLicenseLevel !== 'false'; // if undefined resolve to true by default
      const privileges = authz.privileges.get(respectLicenseLevel);
      const includeActions = request.query.includeActions === 'true';
      const privilegesResponseBody = includeActions
        ? privileges
        : {
            global: Object.keys(privileges.global),
            space: Object.keys(privileges.space),
            features: Object.entries(privileges.features).reduce(
              (acc, [featureId, featurePrivileges]) => {
                acc[featureId] = Object.keys(featurePrivileges);
                return acc;
              },
              {} as Record<string, string[]>
            ),
            reserved: Object.keys(privileges.reserved),
          };

      return response.ok({ body: privilegesResponseBody });
    })
  );
}
