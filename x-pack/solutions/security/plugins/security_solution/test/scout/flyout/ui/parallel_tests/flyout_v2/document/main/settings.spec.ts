/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

/**
 * The flyout settings menu: switching the flyout from overlay to push, which is stored in
 * localStorage and so survives a reload. In push mode EUI pads the flyout's container (the page
 * content) by the flyout width, through an inline padding-inline-end style.
 */
spaceTest.describe(
  'Document flyout v2 — settings',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ apiServices, browserAuth, scoutSpace }) => {
      const { sourceIndex } = await apiServices.prevalence.createPrevalenceFixture(scoutSpace.id);
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      try {
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.prevalence.cleanupPrevalenceFixture(scoutSpace.id);
      }
    });

    spaceTest('switching to push mode is kept after a reload', async ({ page, pageObjects }) => {
      const { documentFlyout } = pageObjects;
      const pushOffset = () =>
        page.evaluate(
          () =>
            document.querySelector<HTMLElement>('[style*="padding-inline-end"]')?.style
              .paddingInlineEnd ?? ''
        );
      await documentFlyout.openForRule(ruleName);
      await expect(documentFlyout.settingsOverlayOption).toBeHidden();
      expect(await pushOffset()).toBe('');

      await documentFlyout.settingsButton.click();
      await documentFlyout.settingsPushOption.click();

      await expect.poll(pushOffset).not.toBe('');

      await page.reload();
      await documentFlyout.waitForAlertFlyout();
      await expect.poll(pushOffset).not.toBe('');
    });
  }
);
