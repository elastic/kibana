/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../../common/ui/fixtures';

test.describe('OverviewSaveLensVisualization', { tag: tags.stateful.classic }, () => {
  test.beforeAll(async ({ syntheticsServices }) => {
    // Without it the overview redirects to Management when this spec runs alone, as the
    // other specs of the config are the ones that enable the Synthetics service otherwise.
    await syntheticsServices.enable();
    await syntheticsServices.cleanUp();
  });

  test.afterAll(async ({ syntheticsServices }) => {
    await syntheticsServices.cleanUp();
  });

  test('opens save lens visualization modal with correct attributes', async ({
    pageObjects,
    page,
    browserAuth,
    syntheticsServices,
  }) => {
    await test.step('login and navigate to overview', async () => {
      await browserAuth.loginAsViewer();
      await page.addInitScript(() => {
        window.localStorage.setItem('MissingRulesCalloutHidden', 'true');
      });
      await pageObjects.syntheticsApp.navigateToOverview(15);
    });

    await test.step('create test monitor via API', async () => {
      await syntheticsServices.addMonitor('Test Overview Save Lens Visualization Monitor', {
        type: 'http',
        urls: 'https://www.google.com',
      });
      await pageObjects.syntheticsApp.refreshOverview();
    });

    await test.step('open save lens visualization', async () => {
      // The old per-monitor error sparklines panel (`overviewErrorsSparklines`)
      // was replaced by the combined "Pings over time" chart.
      const activityChart = page.testSubj.locator('overviewActivityChart');
      const menuIcon = activityChart.locator('[data-test-subj="embeddablePanelToggleMenuIcon"]');
      // Hover the stable panel wrapper (not the transient hover-actions row) and wait for the
      // toggle to be visible before clicking, so the reveal animation can't leave a spacer
      // intercepting the pointer.
      await activityChart.hover();
      await menuIcon.waitFor({ state: 'visible' });
      await menuIcon.click();
      await page.testSubj.click('embeddablePanelAction-expViewSave');
    });

    await test.step('verify prefilled attributes', async () => {
      await expect(page.testSubj.locator('savedObjectTitle')).toHaveValue(
        'Prefilled from exploratory view app'
      );
    });
  });
});
