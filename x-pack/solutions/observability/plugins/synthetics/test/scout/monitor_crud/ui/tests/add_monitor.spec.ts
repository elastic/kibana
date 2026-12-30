/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';
import { FormMonitorType, monitorConfigurations } from '../../../common/ui/fixtures/constants';

test.describe(
  'AddMonitor',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let locationLabel: string;
    let configs: ReturnType<typeof monitorConfigurations>;
    let monitorName: string | undefined;

    test.beforeAll(async ({ syntheticsServices }) => {
      await syntheticsServices.enable();
      const location = await syntheticsServices.ensurePrivateLocationExists();
      locationLabel = location.label;
      configs = monitorConfigurations(locationLabel);
    });

    test.afterEach(async ({ syntheticsServices }) => {
      if (monitorName) {
        await syntheticsServices.deleteMonitorByName(monitorName);
        monitorName = undefined;
      }
    });

    const monitorTypesToTest = [
      FormMonitorType.HTTP,
      FormMonitorType.TCP,
      FormMonitorType.ICMP,
      FormMonitorType.MULTISTEP,
      `${FormMonitorType.MULTISTEP}__recorder` as const,
      FormMonitorType.API,
    ] as const;

    for (const monitorType of monitorTypesToTest) {
      test(`creates, edits, and deletes ${monitorType} monitor`, async ({
        pageObjects,
        page,
        browserAuth,
        config: scoutConfig,
      }) => {
        test.skip(
          scoutConfig.serverless && monitorType === FormMonitorType.API,
          'API Journey monitors are not yet supported on Serverless'
        );
        const config = configs[monitorType];
        monitorName = config.monitorConfig.name;
        const currentMonitorName = monitorName;

        await test.step('setup: login and navigate', async () => {
          await browserAuth.loginAsPrivilegedUser();
          await pageObjects.syntheticsApp.navigateToAddMonitor();
          await pageObjects.syntheticsApp.ensureIsOnMonitorConfigPage();
        });

        await test.step(`create ${monitorType} monitor`, async () => {
          await pageObjects.syntheticsApp.createMonitor({
            monitorConfig: config.monitorConfig,
            monitorType: config.monitorType,
          });
          await pageObjects.syntheticsApp.confirmAndSave();
        });

        await test.step('view monitor details in management UI', async () => {
          await pageObjects.syntheticsApp.navigateToMonitorManagement();
          await pageObjects.syntheticsApp.searchMonitors(currentMonitorName);
          const monitorRow =
            await pageObjects.syntheticsApp.getMonitorRowLocator(currentMonitorName);
          await expect(
            monitorRow.locator('[data-test-subj="syntheticsMonitorDetailsLinkLink"]')
          ).toHaveText(config.monitorListDetails.name);
          await expect(
            monitorRow.locator('[data-test-subj="syntheticsMonitorListLocations"]').locator('a')
          ).toHaveText(config.monitorListDetails.location);
          await expect(
            monitorRow
              .locator('[data-test-subj="syntheticsMonitorListFrequency"]')
              .locator('.euiText')
          ).toHaveText(config.monitorListDetails.schedule);
        });

        await test.step(`edit ${monitorType} monitor`, async () => {
          await pageObjects.syntheticsApp.navigateToEditMonitor(currentMonitorName);
          await expect(
            page.testSubj.locator('syntheticsMonitorInspectShowFlyoutExampleButton')
          ).toBeVisible();
          await expect(page.getByText(locationLabel)).toBeVisible();
          await pageObjects.syntheticsApp.findEditMonitorConfiguration(config.monitorEditDetails);
          await page.testSubj.click('syntheticsMonitorConfigSubmitButton');
          await expect(page.getByText('Monitor updated successfully.')).toBeVisible({
            timeout: 20_000,
          });
        });

        await test.step('cannot save monitor with the same name', async () => {
          await pageObjects.syntheticsApp.navigateToAddMonitor();
          await pageObjects.syntheticsApp.createMonitor({
            monitorConfig: config.monitorConfig,
            monitorType: config.monitorType,
          });
          await expect(page.getByText('Monitor name already exists')).toBeVisible();
          await page.testSubj.click('syntheticsMonitorConfigSubmitButton');
          await page.click('text=Cancel');
        });

        await test.step('delete monitor', async () => {
          await pageObjects.syntheticsApp.navigateToMonitorManagement();
          await pageObjects.syntheticsApp.searchMonitors(currentMonitorName);
          await pageObjects.syntheticsApp.deleteMonitor(currentMonitorName);
          await expect(page.testSubj.locator('uptimeDeleteMonitorSuccess')).toHaveText(
            `Deleted "${currentMonitorName}" monitor successfully.`
          );
          await expect(
            page.testSubj
              .locator('syntheticsMonitorDetailsLinkLink')
              .filter({ hasText: currentMonitorName })
          ).toBeHidden();
        });
      });
    }
  }
);
