/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createOlsHandler, OLS_ROUTE_SECURITY, typeParamsSchema } from './common';
import type { RouteDefinitionParams } from '../..';

/**
 * Defines the route that returns the access policy of a type and whether object-level security
 * (OLS) is enabled. The UI uses it to show the access panel or to leave it out.
 *
 * @param params The route definition parameters.
 */
export function defineGetAccessPolicyRoute(params: RouteDefinitionParams) {
  params.router.get(
    {
      path: '/internal/security/ols/{type}/_policy',
      validate: { params: typeParamsSchema },
      security: OLS_ROUTE_SECURITY,
      options: { access: 'internal' },
    },
    createOlsHandler(
      params,
      async ({ request, response, olsService, policy, spaceId }) => {
        // Anyone who can view objects of the type can read its policy. So the check uses the `view`
        // operation, not every operation at `view` access. The check always includes the login
        // action of the space, so a `view` operation without feature privileges needs access to
        // the space only, as in the OLS service.
        const { hasAllRequested } = await params.authz
          .checkPrivilegesWithRequest(request)
          .atSpace(spaceId, {
            kibana: olsService.getOperationPrivilegeActions(policy, ['view']),
          });
        if (!hasAllRequested) {
          return response.forbidden();
        }

        return response.ok({
          body: {
            enabled: olsService.isEnabled(),
            general_access: policy.generalAccess,
            default_general_access: policy.defaultGeneralAccess,
            entry_access: policy.entryAccess,
            operations: Object.fromEntries(
              Object.entries(policy.operations).map(([name, { access }]) => [name, { access }])
            ),
          },
        });
      },
      { allowDisabled: true }
    )
  );
}
