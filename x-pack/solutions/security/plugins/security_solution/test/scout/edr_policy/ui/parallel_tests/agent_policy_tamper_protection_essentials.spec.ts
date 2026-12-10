/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';

spaceTest.describe(
  'Agent policy settings tamper protection on Security Essentials',
  { tag: tags.serverless.security.essentials },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsSecurityRole('endpoint_operations_analyst');
    });

    spaceTest(
      'shows the tamper protection upsell instead of the controls',
      async ({ pageObjects, endpointPolicy }) => {
        const { agentPolicySettings } = pageObjects;
        const [agentPolicyId] = endpointPolicy.policy_ids;

        await agentPolicySettings.goto(agentPolicyId);

        // The upsell loads lazily: wait for it before checking what must be absent.
        await expect(agentPolicySettings.lockedCard).toBeVisible();
        await expect(agentPolicySettings.lockedCardBadge).toBeVisible();
        await expect(agentPolicySettings.lockedCardTitle).toBeVisible();
        await expect(agentPolicySettings.tamperProtectionSwitch).toBeHidden();
        await expect(agentPolicySettings.missingIntegrationTooltip).toBeHidden();
        await expect(agentPolicySettings.uninstallCommandLink).toBeHidden();
      }
    );
  }
);
