/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';

import { ProtectionModes } from '@kbn/security-solution-endpoint-common';
import { spaceTest, tags } from '../fixtures';

const DETECT_LABEL = 'Detect';
const DISABLE_LABEL = 'Disable';

spaceTest.describe(
  'Policy details - OS settings',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsSecurityRole('endpoint_operations_analyst');
    });

    spaceTest(
      'persists Windows Detect across save and reload without changing other OSs',
      async ({ pageObjects, endpointPolicy }) => {
        const { policySettings } = pageObjects;

        await spaceTest.step('malware protection starts disabled on every OS', async () => {
          await policySettings.goto(endpointPolicy.id);
          // A policy created without a preset has every protection off.
          await expect(policySettings.malwareModeSelect('windows')).toHaveText(DISABLE_LABEL);
          await expect(policySettings.malwareModeSelect('mac')).toHaveText(DISABLE_LABEL);
          await expect(policySettings.malwareModeSelect('linux')).toHaveText(DISABLE_LABEL);
          await expect(policySettings.saveButton).toBeDisabled();
        });

        await spaceTest.step('selecting Detect on Windows enables the save button', async () => {
          await policySettings.selectMalwareMode('windows', ProtectionModes.detect);
          await expect(policySettings.malwareModeSelect('windows')).toHaveText(DETECT_LABEL);
          await expect(policySettings.saveButton).toBeEnabled();
        });

        await spaceTest.step('save', async () => {
          await policySettings.saveAndRedoOnConflict(endpointPolicy.id, () =>
            policySettings.selectMalwareMode('windows', ProtectionModes.detect)
          );
          await expect(policySettings.saveButton).toBeDisabled();
        });

        await spaceTest.step(
          'a fresh load shows Windows at Detect and the other OSs unchanged',
          async () => {
            await policySettings.goto(endpointPolicy.id);
            await expect(policySettings.malwareModeSelect('windows')).toHaveText(DETECT_LABEL);
            await expect(policySettings.malwareModeSelect('mac')).toHaveText(DISABLE_LABEL);
            await expect(policySettings.malwareModeSelect('linux')).toHaveText(DISABLE_LABEL);
          }
        );
      }
    );

    spaceTest(
      'persists a Windows custom YARA signatures change across save and reload without changing other OSs',
      async ({ pageObjects, endpointPolicy }) => {
        const { policySettings } = pageObjects;

        await spaceTest.step('memory protection starts off', async () => {
          await policySettings.goto(endpointPolicy.id);
          await expect(policySettings.memoryProtectionSwitch).toBeChecked({ checked: false });
        });

        await spaceTest.step(
          'turning memory protection on turns custom YARA signatures on for every OS',
          async () => {
            await policySettings.toggleMemoryProtection();
            await expect(policySettings.customYaraSignaturesSwitch('windows')).toBeChecked();
            await expect(policySettings.customYaraSignaturesSwitch('mac')).toBeChecked();
            await expect(policySettings.customYaraSignaturesSwitch('linux')).toBeChecked();
          }
        );

        await spaceTest.step('turn custom YARA signatures off on Windows and save', async () => {
          await policySettings.toggleCustomYaraSignatures('windows');
          await expect(policySettings.customYaraSignaturesSwitch('windows')).toBeChecked({
            checked: false,
          });
          await policySettings.saveAndRedoOnConflict(endpointPolicy.id, async () => {
            await policySettings.toggleMemoryProtection();
            await policySettings.toggleCustomYaraSignatures('windows');
          });
          await expect(policySettings.saveButton).toBeDisabled();
        });

        await spaceTest.step(
          'a fresh load shows custom YARA signatures off on Windows only',
          async () => {
            await policySettings.goto(endpointPolicy.id);
            await expect(policySettings.customYaraSignaturesSwitch('windows')).toBeChecked({
              checked: false,
            });
            await expect(policySettings.customYaraSignaturesSwitch('mac')).toBeChecked();
            await expect(policySettings.customYaraSignaturesSwitch('linux')).toBeChecked();
          }
        );
      }
    );
  }
);
