/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, ENDPOINT_MANAGEMENT_AREAS } from '../fixtures';

const grantedAreas = ENDPOINT_MANAGEMENT_AREAS.filter(
  ({ privilegePrefix }) => privilegePrefix === 'endpoint_list_'
);
/** Response actions history included: the role has no `actions_log_management_read`. */
const deniedAreas = ENDPOINT_MANAGEMENT_AREAS.filter(
  ({ privilegePrefix }) => privilegePrefix !== 'endpoint_list_'
);

spaceTest.describe(
  'Endpoint management page access on Security Complete with Endpoint Complete as t2_analyst',
  // Local serverless only, like the @skipInServerlessMKI Cypress test it replaces; not verified on MKI.
  { tag: ['@local-serverless-security_complete'] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsT2Analyst();
    });

    for (const area of grantedAreas) {
      spaceTest(`opens ${area.pagePath}`, async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(area);

        await expect(endpointManagementPages.readyContent(area)).toBeVisible();
      });
    }

    for (const area of deniedAreas) {
      spaceTest(`shows no privileges on ${area.pagePath}`, async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(area);

        await expect(endpointManagementPages.noPrivilegesPage).toBeVisible();
      });
    }

    spaceTest('is denied the Fleet app', async ({ pageObjects }) => {
      const { endpointManagementPages } = pageObjects;

      await endpointManagementPages.gotoFleetAgents();

      await expect(endpointManagementPages.appAccessDeniedPage).toBeVisible();
    });
  }
);
