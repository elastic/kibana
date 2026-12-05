/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import {
  FLYOUT_V2_URL_PARAM,
  LEGACY_FLYOUT_URL_PARAM,
  encodeFlyoutV2,
  getFlyoutV2Kinds,
} from '../../../../fixtures/alerts';
import { captureCopiedText } from '../../../../fixtures/clipboard';

// The entity flyouts open from the name alone, so these links need no indexed data.
const HOST_NAME = 'scout-url-host';
const USER_NAME = 'scout-url-user';
const SERVICE_NAME = 'scout-url-service';
const ALERTS_APP = 'security/alerts';
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

/**
 * The URLs that open the host, user and service flyouts: a `flyoutV2` URL (restored on reload,
 * cleared on close), the "Copy link to Entity Analytics" link, and the pre-v2 `?flyout=` panels
 * that bookmarks still carry.
 */
spaceTest.describe(
  'Entity flyouts v2 — entry links',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest(
      'a host flyoutV2 URL opens the host flyout, restored on reload and cleared on close',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['host']);

        await page.reload();
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['host']);

        await page.keyboard.press('Escape');
        await expect(hostFlyout.header).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );

    spaceTest(
      'the host "Copy link to Entity Analytics" link opens the Entity Analytics page with the host flyout',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

        const link = await captureCopiedText(page, () => hostFlyout.copyLinkButton.click());
        expect(new URL(link).pathname).toMatch(/\/app\/security\/entity_analytics_home_page$/);

        await page.goto(link);
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['host']);
      }
    );

    spaceTest(
      'a legacy host-panel flyout link opens the host flyout',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [LEGACY_FLYOUT_URL_PARAM]: `(right:(id:host-panel,params:(hostName:${HOST_NAME},scopeId:alerts-page)))`,
          },
        });

        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: a right-only legacy link doesn't write `flyoutV2` yet (fixed by #309316). Once it
        // lands, assert `getFlyoutV2Kinds(page.url())` is ['host'] and that a reload keeps the flyout.
      }
    );

    spaceTest(
      'a legacy host link with the alerts tab opens the alerts tool as root and the host as its child',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        const params = `hostName:${HOST_NAME},scopeId:alerts-page`;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [LEGACY_FLYOUT_URL_PARAM]: `(left:(id:host_details,params:(${params},path:(tab:csp_insights,subTab:alertsTabId))),right:(id:host-panel,params:(${params})))`,
          },
        });

        await expect(hostFlyout.alertsInsightsTool).toBeVisible({
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME);
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: this left + right legacy link doesn't write `flyoutV2` (the URL has none once the
        // legacy param is dropped), so a reload loses both flyouts. Likely the same interop gap as
        // the right-only links (#309316). Assert ['entityAlertsInsights', 'host'] once it's fixed.
      }
    );

    spaceTest(
      'a restored host alerts tool opens the host flyout from its title',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([
              { kind: 'entityAlertsInsights', entityType: 'host', value: HOST_NAME },
            ]),
          },
        });
        await expect(hostFlyout.alertsInsightsTool).toBeVisible({
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(hostFlyout.header).toBeHidden();

        await hostFlyout.alertsInsightsToolTitle.click();
        await expect(hostFlyout.title).toHaveText(HOST_NAME);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()))
          .toStrictEqual(['entityAlertsInsights', 'host']);
      }
    );

    spaceTest(
      'a user flyoutV2 URL opens the user flyout, restored on reload',
      async ({ page, pageObjects }) => {
        const { userFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'user', userName: USER_NAME }]),
          },
        });
        await expect(userFlyout.title).toHaveText(USER_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

        await page.reload();
        await expect(userFlyout.title).toHaveText(USER_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['user']);
      }
    );

    spaceTest(
      'a legacy user-panel flyout link opens the user flyout',
      async ({ page, pageObjects }) => {
        const { userFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [LEGACY_FLYOUT_URL_PARAM]: `(right:(id:user-panel,params:(userName:${USER_NAME},scopeId:alerts-page)))`,
          },
        });

        await expect(userFlyout.title).toHaveText(USER_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: assert `flyoutV2` is ['user'] once #309316 lands (right-only legacy links).
      }
    );

    spaceTest(
      'a service flyoutV2 URL opens the service flyout, and its copied link reopens it on Entity Analytics',
      async ({ page, pageObjects }) => {
        const { serviceFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'service', serviceName: SERVICE_NAME }]),
          },
        });
        await expect(serviceFlyout.title).toHaveText(SERVICE_NAME, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        await page.reload();
        await expect(serviceFlyout.title).toHaveText(SERVICE_NAME, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['service']);

        const link = await captureCopiedText(page, () => serviceFlyout.copyLinkButton.click());
        await page.goto(link);
        await expect(serviceFlyout.title).toHaveText(SERVICE_NAME, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['service']);
      }
    );

    spaceTest(
      'without a store record, the host and user titles link to their details pages in a new tab',
      async ({ page, pageObjects }) => {
        const { hostFlyout, userFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(hostFlyout.titleLink).toHaveAttribute('target', '_blank');
        await expect(hostFlyout.titleLink).toHaveAttribute(
          'href',
          new RegExp(`/app/security/hosts/name/${HOST_NAME}`)
        );

        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'user', userName: USER_NAME }]),
          },
        });
        await expect(userFlyout.title).toHaveText(USER_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(userFlyout.titleLink).toHaveAttribute('target', '_blank');
        // The user link lands on the Events tab.
        await expect(userFlyout.titleLink).toHaveAttribute(
          'href',
          new RegExp(`/app/security/users/name/${USER_NAME}/events`)
        );
      }
    );

    spaceTest(
      'a second tab restores the same flyoutV2 URL on its own, and closing it there leaves the first tab alone',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

        const secondTab = await page.context().newPage();
        await secondTab.goto(page.url());
        const secondTabTitle = secondTab
          .getByTestId('host-panel-header')
          .getByTestId('flyoutTitleText');
        await expect(secondTabTitle).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

        await secondTab.keyboard.press('Escape');
        await expect(secondTabTitle).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(secondTab.url())).toStrictEqual([]);
        await secondTab.close();

        await expect(hostFlyout.title).toHaveText(HOST_NAME);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['host']);
      }
    );

    spaceTest(
      'closing a flyout replaces the URL, so browser Back skips the closed flyout',
      async ({ page, pageObjects }) => {
        const { hostFlyout } = pageObjects;
        await page.gotoApp('security/hosts');
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

        await page.keyboard.press('Escape');
        await expect(hostFlyout.header).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);

        // A pushed close would leave the `[host]` entry behind, and Back would reopen the flyout.
        await page.goBack();
        await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/app\/security\/hosts/);
        await expect(hostFlyout.header).toBeHidden();
      }
    );
  }
);
