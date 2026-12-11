/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2 } from '../../../fixtures/alerts';

// The entity flyouts open from the name alone, so these specs need no indexed data.
const HOST_NAME = 'scout-settings-host';
const USER_NAME = 'scout-settings-user';
const ALERTS_APP = 'security/alerts';
const WIDTH_STORAGE_KEY = 'securitySolution.flyoutV2.width';
const SAVED_WIDTH = 777;
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

/**
 * The flyout settings every flyout_v2 flyout shares through localStorage: overlay vs push, and the
 * saved width with its "Reset size". The document flyout's own push spec is
 * `document/main/settings.spec.ts`.
 */
spaceTest.describe(
  'Flyouts v2 — shared settings',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest(
      'push mode chosen on one flyout type applies to the others',
      async ({ page, pageObjects }) => {
        const { flyoutSettings, hostFlyout, userFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        expect(await flyoutSettings.pushOffset()).toBe('');

        await flyoutSettings.button.click();
        await flyoutSettings.pushOption.click();
        await expect.poll(() => flyoutSettings.pushOffset()).not.toBe('');

        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'user', userName: USER_NAME }]),
          },
        });
        await expect(userFlyout.title).toHaveText(USER_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect.poll(() => flyoutSettings.pushOffset()).not.toBe('');
      }
    );

    spaceTest(
      'a saved width is kept on reload, and Reset size clears it',
      async ({ page, pageObjects }) => {
        const { flyoutSettings, hostFlyout } = pageObjects;
        const flyoutWidth = () => flyoutSettings.flyoutWidth(hostFlyout.header);
        const hostUrl = {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        };

        // Save a width as a drag-resize would (`onResize` writes it in pixels).
        await page.gotoApp(ALERTS_APP);
        await page.evaluate(
          ([key, width]) => window.localStorage.setItem(key, width),
          [WIDTH_STORAGE_KEY, String(SAVED_WIDTH)]
        );

        await page.gotoApp(ALERTS_APP, hostUrl);
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect.poll(flyoutWidth).toBe(SAVED_WIDTH);

        await page.reload();
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect.poll(flyoutWidth).toBe(SAVED_WIDTH);

        await flyoutSettings.button.click();
        await flyoutSettings.resetSizeButton.click();
        await expect.poll(() => flyoutSettings.storedValue(WIDTH_STORAGE_KEY)).toBeNull();
        await expect.poll(flyoutWidth).not.toBe(SAVED_WIDTH);

        // Nothing is left to reset.
        await flyoutSettings.button.click();
        await expect(flyoutSettings.resetSizeButton).toBeDisabled();
      }
    );
  }
);
