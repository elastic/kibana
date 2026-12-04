/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import {
  FLYOUT_V2_URL_PARAM,
  LEGACY_FLYOUT_URL_PARAM,
  encodeFlyoutV2,
  getAlertDocument,
  getFlyoutV2Kinds,
  type AlertDocument,
} from '../../../../fixtures/alerts';
import { captureCopiedText } from '../../../../fixtures/clipboard';

const ALERTS_PAGE_SCOPE_ID = 'alerts-page';
// Entry links load the whole alerts page, then fetch the document before the flyout opens.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
// The interop hook rewrites the URL once the document fetch settles.
const URL_REWRITE_TIMEOUT_MS = 15_000;

/**
 * Links that land on a document flyout from outside the alerts table: the alert details redirect
 * route (used by cases, rule action notifications and the alert "share" link) and the pre-v2
 * `?flyout=` URLs that bookmarks and old notifications still carry.
 */
spaceTest.describe(
  'Document flyout v2 — entry links',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;
    let alert: AlertDocument;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, esClient, scoutSpace }, testInfo) => {
      // Rule execution can be slow under parallel load.
      testInfo.setTimeout(testInfo.timeout + 120_000);

      // Scope the rule to a single space-owned source document so it raises exactly one alert.
      const { sourceIndex } = await apiServices.host.createHostFixture(scoutSpace.id);

      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 120_000);
      alert = await getAlertDocument(esClient, scoutSpace.id, ruleName);

      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      try {
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.host.cleanupHostFixture(scoutSpace.id);
      }
    });

    spaceTest(
      'alert details redirect link opens the alerts page with the document flyout',
      async ({ page, pageObjects }) => {
        await page.gotoApp(`security/alerts/redirect/${alert.id}`, {
          params: { index: alert.index, timestamp: alert.timestamp },
        });

        await expect(pageObjects.documentFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(page).toHaveURL(/\/app\/security\/alerts\?/);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);

        // The redirect filters the table down to the linked alert.
        await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);
      }
    );

    spaceTest(
      'the header share button copies the redirect link, which reopens the same alert',
      async ({ page, pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        const link = await captureCopiedText(page, () => documentFlyout.shareButton.click());
        expect(new URL(link).pathname).toMatch(
          new RegExp(`/app/security/alerts/redirect/${alert.id}$`)
        );

        await page.goto(link);
        await expect(documentFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);
      }
    );

    spaceTest(
      'legacy flyout link with a right panel opens the document flyout and drops the legacy param',
      async ({ page, pageObjects }) => {
        const legacyState = {
          right: {
            id: 'document-details-right',
            params: { id: alert.id, indexName: alert.index, scopeId: ALERTS_PAGE_SCOPE_ID },
          },
        };

        await page.gotoApp('security/alerts', {
          params: { [LEGACY_FLYOUT_URL_PARAM]: encode(legacyState) },
        });

        await expect(pageObjects.documentFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: the document flyout opened from a right-only legacy link does not write `flyoutV2`,
        // so a reload loses it (the left-panel case below does write it). Assert
        // `getFlyoutV2Kinds(page.url())` equals ['document'] once that is fixed.
      }
    );

    spaceTest(
      'legacy flyout link with a left panel opens the tool as root and the document as its child',
      async ({ page, pageObjects }) => {
        const legacyState = {
          right: {
            id: 'document-details-right',
            params: { id: alert.id, indexName: alert.index, scopeId: ALERTS_PAGE_SCOPE_ID },
          },
          left: {
            id: 'document-details-left',
            params: { id: alert.id, indexName: alert.index, scopeId: ALERTS_PAGE_SCOPE_ID },
            path: { tab: 'insights', subTab: 'correlations' },
          },
        };

        await page.gotoApp('security/alerts', {
          params: { [LEGACY_FLYOUT_URL_PARAM]: encode(legacyState) },
        });

        await expect(pageObjects.correlationsTool.toolsFlyoutHeader).toBeVisible({
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await pageObjects.documentFlyout.waitForChildDocumentFlyout();
        await expect(pageObjects.documentFlyout.childDocumentAlertTitle).toContainText(ruleName);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url()), { timeout: URL_REWRITE_TIMEOUT_MS })
          .toStrictEqual(['documentCorrelations', 'document']);
        expect(new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM)).toBe(false);
      }
    );

    spaceTest(
      'malformed legacy flyout link is dropped and leaves the alerts page usable',
      async ({ page, pageObjects }) => {
        await page.gotoApp('security/alerts', {
          params: { [LEGACY_FLYOUT_URL_PARAM]: '(right:(id:' },
        });

        await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        expect(new URL(page.url()).searchParams.has(FLYOUT_V2_URL_PARAM)).toBe(false);
        await expect(pageObjects.documentFlyout.title).toBeHidden();
      }
    );

    spaceTest(
      'legacy flyout link to an alert that does not exist shows a not-found state',
      async ({ page, pageObjects, scoutSpace }) => {
        const legacyState = {
          right: {
            id: 'document-details-right',
            params: {
              id: 'scout-missing-alert-id',
              indexName: `.alerts-security.alerts-${scoutSpace.id}`,
            },
          },
        };

        await page.gotoApp('security/alerts', {
          params: { [LEGACY_FLYOUT_URL_PARAM]: encode(legacyState) },
        });

        await expect(pageObjects.documentFlyout.notFoundCallout).toBeVisible({
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);
      }
    );

    spaceTest(
      'a flyoutV2 link to an alert that does not exist shows a not-found state',
      async ({ page, pageObjects, scoutSpace }) => {
        await page.gotoApp('security/alerts', {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([
              {
                kind: 'document',
                documentId: 'scout-missing-alert-id',
                indexName: `.alerts-security.alerts-${scoutSpace.id}`,
              },
            ]),
          },
        });

        await expect(pageObjects.documentFlyout.notFoundCallout).toBeVisible({
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);
      }
    );
  }
);
