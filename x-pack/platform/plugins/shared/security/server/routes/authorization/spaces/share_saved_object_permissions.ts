/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectType, z } from '@kbn/zod';

import type { RouteDefinitionParams } from '../..';
import { wrapIntoCustomErrorResponse } from '../../../errors';
import { createLicensedRouteHandler } from '../../licensed_route_handler';
import { jsonFromString } from '../../schemas';

export function defineShareSavedObjectPermissionRoutes({
  router,
  authz,
  license,
}: RouteDefinitionParams) {
  router.get(
    {
      path: '/internal/security/_share_saved_object_permissions',
      security: {
        authz: {
          enabled: false,
          reason: `This route delegates authorization to the internal authorization service's checkPrivilegesWithRequest function`,
        },
      },
      validate: { query: jsonFromString(z.strictObject({ type: savedObjectType.warn() })) },
    },
    createLicensedRouteHandler(async (context, request, response) => {
      let shareToAllSpaces = true;
      const { type } = request.query;

      if (!license.isEnabled()) {
        return response.notFound();
      }

      try {
        const checkPrivileges = authz.checkPrivilegesWithRequest(request);
        shareToAllSpaces = (
          await checkPrivileges.globally({
            kibana: authz.actions.savedObject.get(type, 'share_to_space'),
          })
        ).hasAllRequested;
      } catch (error) {
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
      return response.ok({ body: { shareToAllSpaces } });
    })
  );
}
