/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { SLI_RETENTION_DEFAULT_PERIOD_DAYS } from '@kbn/slo-constants';
import { test } from '../fixtures';

const GLOBAL_SETTINGS_PATH = 'api/observability/slo_settings/global';
const API_VERSION_HEADER = { 'elastic-api-version': '2023-10-31' };

interface SliRetention {
  enabled: boolean;
  periodDays: number;
}

const getSliRetention = async (kbnClient: KbnClient): Promise<SliRetention> => {
  const { data } = await kbnClient.request<{ sliRetention: SliRetention }>({
    method: 'GET',
    path: GLOBAL_SETTINGS_PATH,
    headers: API_VERSION_HEADER,
  });
  const { enabled, periodDays } = data.sliRetention;
  return { enabled, periodDays };
};

const putSliRetention = (kbnClient: KbnClient, sliRetention: SliRetention) =>
  kbnClient.request({
    method: 'PUT',
    path: GLOBAL_SETTINGS_PATH,
    headers: API_VERSION_HEADER,
    body: { sliRetention },
  });

test.describe(
  'SLO global settings',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let original: SliRetention | undefined;

    test.beforeAll(async ({ kbnClient }) => {
      original = await getSliRetention(kbnClient);
      await putSliRetention(kbnClient, {
        enabled: false,
        periodDays: SLI_RETENTION_DEFAULT_PERIOD_DAYS,
      });
    });

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsAdmin();
    });

    // The API cannot delete the settings: restore the values found, saved if they were defaults.
    test.afterAll(async ({ kbnClient }) => {
      if (original) {
        await putSliRetention(kbnClient, original);
      }
    });

    test('saves the SLI retention and shows it after a reload', async ({ page, pageObjects }) => {
      const { slo, toasts } = pageObjects;

      await test.step('open the Global tab', async () => {
        await slo.gotoSettings();
        await slo.openGlobalSettingsTab();
        await expect(slo.sliRetentionSwitch).toHaveAttribute('aria-checked', 'false');
      });

      await test.step('enable SLI retention for 400 days and confirm', async () => {
        await slo.enableSliRetention(400);
        await expect(slo.sliRetentionConfirmModal).toContainText('older than 400 days');
        await slo.confirmSliRetention();
        await toasts.waitForToastWithText('Global SLO settings saved');
      });

      await test.step('the saved value is shown after switching tabs', async () => {
        await slo.openSpaceSettingsTab();
        await slo.openGlobalSettingsTab();
        await expect(slo.sliRetentionSwitch).toHaveAttribute('aria-checked', 'true');
        await expect(slo.sliRetentionPeriod).toHaveValue('400');
      });

      await test.step('the saved value is shown after a reload', async () => {
        await page.reload();
        await slo.globalSettingsForm.waitFor({ state: 'visible' });
        await expect(page).toHaveURL(/\/settings\/global$/);
        await expect(slo.sliRetentionSwitch).toHaveAttribute('aria-checked', 'true');
        await expect(slo.sliRetentionPeriod).toHaveValue('400');
      });
    });
  }
);
