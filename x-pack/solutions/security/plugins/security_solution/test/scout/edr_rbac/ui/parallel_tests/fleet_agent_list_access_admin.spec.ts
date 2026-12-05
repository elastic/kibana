/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest } from '../fixtures';

/**
 * `admin` holds `application: '*'`, the serverless counterpart of the superuser the original test
 * logged in as, so it is the role under test here rather than a convenience login.
 */
spaceTest.describe(
  'Fleet access on Security Complete with Endpoint Complete as admin',
  // Local serverless only, like the @skipInServerlessMKI Cypress test it replaces; not verified on MKI.
  { tag: ['@local-serverless-security_complete'] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsSecurityRole('admin');
    });

    spaceTest('opens the Fleet agent list', async ({ pageObjects }) => {
      const { endpointManagementPages } = pageObjects;

      await endpointManagementPages.gotoFleetAgents();

      await expect(endpointManagementPages.fleetAgentListTable).toBeVisible();
    });
  }
);
