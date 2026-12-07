/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { spaceTest, ENDPOINT_MANAGEMENT_AREAS } from '../fixtures';

/**
 * Endpoint Essentials grants these pages through the product tier. Endpoint exceptions also needs
 * the `endpointExceptionsMovedUnderManagement` experimental flag (on by default) to be routed here.
 */
const GRANTED_PREFIXES: readonly string[] = [
  'endpoint_list_',
  'policy_management_',
  'trusted_applications_',
  'blocklist_',
  'event_filters_',
  'endpoint_exceptions_',
];

/** The role holds these privileges, but only Endpoint Complete includes the features. */
const TIER_DENIED_PREFIXES: readonly string[] = [
  'actions_log_management_',
  'host_isolation_exceptions_',
  'trusted_devices_',
];

const grantedAreas = ENDPOINT_MANAGEMENT_AREAS.filter(({ privilegePrefix }) =>
  GRANTED_PREFIXES.includes(privilegePrefix)
);
const tierDeniedAreas = ENDPOINT_MANAGEMENT_AREAS.filter(({ privilegePrefix }) =>
  TIER_DENIED_PREFIXES.includes(privilegePrefix)
);

spaceTest.describe(
  'Endpoint management page access on Security Essentials with Endpoint Essentials',
  { tag: tags.serverless.security.essentials },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsSecurityRole('endpoint_operations_analyst');
    });

    for (const area of grantedAreas) {
      spaceTest(`opens ${area.pagePath}`, async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(area);

        await expect(endpointManagementPages.readyContent(area)).toBeVisible();
      });
    }

    for (const area of tierDeniedAreas) {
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
