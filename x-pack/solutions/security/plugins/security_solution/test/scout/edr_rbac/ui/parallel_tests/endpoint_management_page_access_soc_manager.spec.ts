/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, ENDPOINT_MANAGEMENT_AREAS } from '../fixtures';

const GRANTED_PREFIXES: readonly string[] = ['endpoint_list_', 'policy_management_'];

const WRITABLE_ARTIFACT_PREFIXES: readonly string[] = [
  'trusted_applications_',
  'trusted_devices_',
  'event_filters_',
  'blocklist_',
  'host_isolation_exceptions_',
];

const areasFor = (prefixes: readonly string[]) =>
  prefixes.map((prefix) => {
    const area = ENDPOINT_MANAGEMENT_AREAS.find(
      ({ privilegePrefix }) => privilegePrefix === prefix
    );
    if (!area) {
      throw new Error(`No Endpoint management area has the privilege prefix ${prefix}`);
    }
    return area;
  });

const grantedAreas = areasFor(GRANTED_PREFIXES);
const writableArtifactAreas = areasFor(WRITABLE_ARTIFACT_PREFIXES);

spaceTest.describe(
  'Endpoint management page access on Security Complete with Endpoint Complete as soc_manager',
  // Local serverless only, like the @skipInServerlessMKI Cypress test it replaces; not verified on MKI.
  { tag: ['@local-serverless-security_complete'] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsSocManager();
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

    spaceTest('is denied the Fleet app', async ({ pageObjects }) => {
      const { endpointManagementPages } = pageObjects;

      await endpointManagementPages.gotoFleetAgents();

      await expect(endpointManagementPages.appAccessDeniedPage).toBeVisible();
    });
  }
);
