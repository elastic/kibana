/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';

spaceTest.describe(
  'Policy details - policy settings',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsSecurityRole('endpoint_operations_analyst');
    });

    spaceTest('unsaved changes guard', async ({ page, pageObjects, endpointPolicy }) => {
      const { policySettings, policyDetailsUnsavedChangesModal, protectionUpdates } = pageObjects;

      const initialMalwareChecked = await spaceTest.step(
        'a change to the form enables the save button',
        async () => {
          await policySettings.goto(endpointPolicy.id);
          await expect(policySettings.saveButton).toBeDisabled();
          await expect(policySettings.protectionUpdatesTab).toBeVisible();
          const initial = await policySettings.malwareProtectionSwitch.isChecked();

          await policySettings.toggleMalwareProtection();
          await expect(policySettings.malwareProtectionSwitch).toBeChecked({ checked: !initial });
          await expect(policySettings.saveButton).toBeEnabled();
          return initial;
        }
      );

      await spaceTest.step('Back keeps the user and the change on the tab', async () => {
        await policySettings.openProtectionUpdatesTab();
        await expect(policyDetailsUnsavedChangesModal.modal).toBeVisible();
        await policyDetailsUnsavedChangesModal.back();
        await expect(page).toHaveURL(/\/settings/);
        await expect(policySettings.malwareProtectionSwitch).toBeChecked({
          checked: !initialMalwareChecked,
        });
        await expect(policySettings.saveButton).toBeEnabled();
      });

      await spaceTest.step('Continue without saving opens the protection updates tab', async () => {
        await policySettings.openProtectionUpdatesTab();
        await expect(policyDetailsUnsavedChangesModal.modal).toBeVisible();
        await policyDetailsUnsavedChangesModal.continueWithoutSaving();
        await expect(page).toHaveURL(/\/protectionUpdates/);
        await expect(protectionUpdates.title).toBeVisible();
      });

      await spaceTest.step('the discarded change is gone on the settings tab', async () => {
        await protectionUpdates.openSettingsTab();
        await expect(page).toHaveURL(/\/settings/);
        await expect(policySettings.malwareProtectionSwitch).toBeChecked({
          checked: initialMalwareChecked,
        });
        await expect(policySettings.saveButton).toBeDisabled();
      });

      await spaceTest.step('the discarded change was not saved to the policy', async () => {
        // Switching tabs reuses the cached policy; a fresh load reads it back from Fleet.
        await policySettings.goto(endpointPolicy.id);
        await expect(policySettings.malwareProtectionSwitch).toBeChecked({
          checked: initialMalwareChecked,
        });
        await expect(policySettings.saveButton).toBeDisabled();
      });
    });
  }
);
