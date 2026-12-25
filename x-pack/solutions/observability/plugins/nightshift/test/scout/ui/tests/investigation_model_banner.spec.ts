/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID } from '@kbn/significant-events-schema';
import { mockNightshiftSetUp, test } from '../fixtures';

const NIGHTSHIFT_PAGE_LOAD_TIMEOUT = 60_000;
const FEATURE_SETTINGS_PATH = '/api/model_management/feature_settings';
const FEATURE_SETTINGS_HEADERS = { 'elastic-api-version': '2023-10-31' };

interface FeatureSettings {
  features: Array<{ feature_id: string; endpoints: Array<{ id: string }> }>;
}

test.describe(
  'Nightshift investigation model banner',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    test.beforeAll(async ({ apiServices, config }) => {
      test.skip(
        config.isCloud === true,
        `Cannot override '${NIGHTSHIFT_ENABLED_FLAG}' on Cloud deployments`
      );
      if (config.isCloud) {
        return;
      }

      // The flag registers the investigation inference feature on the Feature settings page.
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [NIGHTSHIFT_ENABLED_FLAG]: true,
        },
      });
    });

    test.beforeEach(async ({ browserAuth, page }) => {
      await mockNightshiftSetUp(page);
      await browserAuth.loginAsAdmin();
    });

    test.afterEach(async ({ config, kbnClient }) => {
      if (config.isCloud) {
        return;
      }
      // Drop the investigation model picked by the test, keeping the other features.
      const { data } = await kbnClient.request<FeatureSettings>({
        method: 'GET',
        path: FEATURE_SETTINGS_PATH,
        headers: FEATURE_SETTINGS_HEADERS,
      });
      await kbnClient.request({
        method: 'PUT',
        path: FEATURE_SETTINGS_PATH,
        headers: FEATURE_SETTINGS_HEADERS,
        body: {
          features: data.features.filter(
            ({ feature_id: featureId }) =>
              featureId !== NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID
          ),
        },
      });
    });

    test.afterAll(async ({ apiServices, config }) => {
      if (config.isCloud) {
        return;
      }
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [NIGHTSHIFT_ENABLED_FLAG]: null,
        },
      });
    });

    test('reports an investigation model that does not exist and links to Feature settings', async ({
      kbnClient,
      page,
    }) => {
      // The route does not check that endpoints exist, so it saves a model the deployment lacks.
      await kbnClient.request({
        method: 'PUT',
        path: `${FEATURE_SETTINGS_PATH}/${NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID}`,
        headers: FEATURE_SETTINGS_HEADERS,
        body: { endpoints: [{ id: '.scout-missing-model-chat_completion' }] },
      });

      await page.gotoApp('nightshift');
      const banner = page.getByTestId('nightshiftInvestigationModelUnavailableBanner');
      await expect(banner).toBeVisible({ timeout: NIGHTSHIFT_PAGE_LOAD_TIMEOUT });
      await expect(banner).toContainText(
        'None of the models picked for the Nightshift investigation step in Feature settings exist'
      );

      await page
        .getByTestId('nightshiftInvestigationModelUnavailableBannerOpenSettingsButton')
        .click();
      await expect(page).toHaveURL(/\/app\/management\/modelManagement\/model_settings/);
    });
  }
);
