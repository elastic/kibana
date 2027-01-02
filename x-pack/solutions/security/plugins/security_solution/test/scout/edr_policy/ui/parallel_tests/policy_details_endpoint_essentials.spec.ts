/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';
import type { ProtectionCardKey } from '../fixtures/page_objects/policy_settings';

const PROTECTIONS_WITH_NOTIFICATIONS: readonly ProtectionCardKey[] = [
  'malware',
  'ransomware',
  'memory',
  'behaviour',
];

spaceTest.describe(
  'Policy details on Security Essentials with Endpoint Essentials',
  { tag: tags.serverless.security.essentials },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsEndpointOperationsAnalyst();
    });

    spaceTest(
      'shows the protection updates upsell instead of the tab content',
      async ({ pageObjects, endpointPolicy }) => {
        const { protectionUpdates } = pageObjects;

        await protectionUpdates.gotoUpsell(endpointPolicy.id);

        await expect(protectionUpdates.lockedCard).toBeVisible();
        await expect(protectionUpdates.lockedCardBadge).toBeVisible();
        await expect(protectionUpdates.lockedCardTitle).toBeVisible();
        await expect(protectionUpdates.layout).toBeHidden();
      }
    );

    spaceTest(
      'shows the custom notification upsell instead of the message input',
      async ({ pageObjects, endpointPolicy }) => {
        const { policySettings } = pageObjects;

        await policySettings.goto(endpointPolicy.id);

        for (const protection of PROTECTIONS_WITH_NOTIFICATIONS) {
          await spaceTest.step(`${protection} protection`, async () => {
            // A policy created without a preset has every protection off, and the notification
            // settings only render once it is on.
            await policySettings.protectionSwitch(protection).click();

            await expect(policySettings.customNotificationLockedCard(protection)).toBeVisible();
            await expect(
              policySettings.customNotificationLockedCardBadge(protection)
            ).toBeVisible();
            await expect(
              policySettings.customNotificationLockedCardTitle(protection)
            ).toBeVisible();
            await expect(policySettings.customNotificationMessage(protection)).toBeHidden();
          });
        }
      }
    );
  }
);
