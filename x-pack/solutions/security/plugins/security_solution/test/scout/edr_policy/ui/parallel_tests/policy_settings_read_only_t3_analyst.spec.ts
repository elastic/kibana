/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';

spaceTest.describe(
  'Policy settings on Security Complete with Endpoint Complete as t3_analyst',
  { tag: tags.serverless.security.complete },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      // Has policy management read but not write.
      await browserAuth.loginAsT3Analyst();
    });

    spaceTest(
      'opens the policy settings without a save button',
      async ({ pageObjects, endpointPolicy }) => {
        const { policySettings } = pageObjects;

        await policySettings.goto(endpointPolicy.id);

        await expect(policySettings.saveButton).toBeHidden();
        await expect(policySettings.malwareProtectionSwitch).toBeDisabled();
      }
    );
  }
);
