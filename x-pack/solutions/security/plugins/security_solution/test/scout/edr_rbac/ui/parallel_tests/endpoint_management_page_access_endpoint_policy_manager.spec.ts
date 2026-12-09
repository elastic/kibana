/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, ENDPOINT_MANAGEMENT_AREAS } from '../fixtures';

const GRANTED_PREFIXES: readonly string[] = ['endpoint_list_', 'policy_management_'];

const grantedAreas = ENDPOINT_MANAGEMENT_AREAS.filter(({ privilegePrefix }) =>
  GRANTED_PREFIXES.includes(privilegePrefix)
);
/**
 * The other artifact list pages are checked for this role by the `edr_artifacts` WRITE flows
 * (`describeArtifactListPage` and `describeArtifactListPageItemScoped`); Trusted devices has none.
 */
const writableArtifactAreas = ENDPOINT_MANAGEMENT_AREAS.filter(
  ({ privilegePrefix }) => privilegePrefix === 'trusted_devices_'
);
const deniedAreas = ENDPOINT_MANAGEMENT_AREAS.filter(
  ({ privilegePrefix }) => privilegePrefix === 'actions_log_management_'
);

spaceTest.describe(
  'Endpoint management page access on Security Complete with Endpoint Complete as endpoint_policy_manager',
  // Local serverless only, like the @skipInServerlessMKI Cypress test it replaces; not verified on MKI.
  { tag: ['@local-serverless-security_complete'] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsEndpointPolicyManager();
    });

    for (const area of grantedAreas) {
      spaceTest(`opens ${area.pagePath}`, async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(area);

        await expect(endpointManagementPages.readyContent(area)).toBeVisible();
      });
    }

    for (const area of writableArtifactAreas) {
      spaceTest(`can add an entry on ${area.pagePath}`, async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(area);

        await expect(endpointManagementPages.artifactAddControl(area)).toBeVisible();
      });
    }

    for (const area of deniedAreas) {
      spaceTest(`shows no privileges on ${area.pagePath}`, async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(area);

        await expect(endpointManagementPages.noPrivilegesPage).toBeVisible();
      });
    }

    spaceTest('opens the Fleet agent list', async ({ pageObjects }) => {
      const { endpointManagementPages } = pageObjects;

      await endpointManagementPages.gotoFleetAgents();

      await expect(endpointManagementPages.fleetAgentListTable).toBeVisible();
    });
  }
);
