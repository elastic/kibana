/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteOptions } from '.';
import { ORGANIZATION_ACCESS_ROUTE } from '../../common/constants';
import type { CloudOrganizationAccessResponse } from '../../common/types';

export const setOrganizationAccessRoute = ({ router }: RouteOptions) => {
  router.versioned
    .get({
      path: ORGANIZATION_ACCESS_ROUTE,
      access: 'internal',
      security: {
        authz: {
          enabled: false,
          reason: 'This route only reports what UIAM grants the current user',
        },
      },
    })
    .addVersion({ version: '1', validate: false }, async (context, request, response) => {
      const { uiam } = (await context.core).security.authz;
      if (!uiam) {
        const body: CloudOrganizationAccessResponse = { access: null };
        return response.ok({ body });
      }

      const [canViewBillingDetails, canInviteOrganizationMembers] = await Promise.all([
        uiam.canViewBillingDetails(),
        uiam.canInviteOrganizationMembers(),
      ]);
      const body: CloudOrganizationAccessResponse = {
        access: { canViewBillingDetails, canInviteOrganizationMembers },
      };
      return response.ok({ body });
    });
};
