/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, getEndpointManagementAreas } from '../fixtures';

const grantedAreas = getEndpointManagementAreas(['endpoint_list_']);
const writableArtifactAreas = getEndpointManagementAreas(['blocklist_', 'endpoint_exceptions_']);
const deniedAreas = getEndpointManagementAreas([
  'policy_management_',
  'trusted_applications_',
  'trusted_devices_',
  'event_filters_',
  'host_isolation_exceptions_',
]);
const [responseActionsHistoryArea] = getEndpointManagementAreas(['actions_log_management_']);

spaceTest.describe(
  'Endpoint management page access on Security Complete with Endpoint Complete as threat_intelligence_analyst',
  // Local serverless only, like the @skipInServerlessMKI Cypress test it replaces; not verified on MKI.
  { tag: ['@local-serverless-security_complete'] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsThreatIntelligenceAnalyst();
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

    // The role has no `actions_log_management_read`.
    spaceTest(
      `shows no privileges on the Response actions history ${responseActionsHistoryArea.pagePath}`,
      async ({ pageObjects }) => {
        const { endpointManagementPages } = pageObjects;

        await endpointManagementPages.goto(responseActionsHistoryArea);

        await expect(endpointManagementPages.noPrivilegesPage).toBeVisible();
      }
    );

    spaceTest('is denied the Fleet app', async ({ pageObjects }) => {
      const { endpointManagementPages } = pageObjects;

      await endpointManagementPages.gotoFleetAgents();

      await expect(endpointManagementPages.appAccessDeniedPage).toBeVisible();
    });
  }
);
