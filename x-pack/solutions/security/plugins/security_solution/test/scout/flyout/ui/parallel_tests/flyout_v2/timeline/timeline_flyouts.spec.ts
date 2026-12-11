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
  FLYOUT_V2_TIMELINE_URL_PARAM,
  getAlertDocument,
  getFlyoutV2Kinds,
  type AlertDocument,
} from '../../../fixtures/alerts';

const ALERTS_APP = 'security/alerts';
const LEGACY_TIMELINE_FLYOUT_URL_PARAM = 'timelineFlyout';
const TIMELINE_SCOPE_ID = 'timeline-1';
// Entry links load the whole page, open Timeline, then fetch the document.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

/** The `timeline` URL param that opens Timeline on its query tab, searching one document. */
const timelineParamFor = (alert: AlertDocument) =>
  encode({
    activeTab: 'query',
    isOpen: true,
    query: { kind: 'kuery', expression: `_id: ${alert.id}` },
  });

/**
 * Flyouts opened from Timeline belong to Timeline's own history group: they open above Timeline and
 * live in the `flyoutV2Timeline` URL param, apart from the page's `flyoutV2` flyouts.
 */
spaceTest.describe(
  'Timeline flyouts v2',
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
      'a legacy timelineFlyout link (Explore in Timeline) opens Timeline and the document flyout',
      async ({ page, pageObjects }) => {
        const { documentFlyout, timelinePage } = pageObjects;
        // The shape Discover's "Explore in Timeline" link still generates (`get_explore_url.ts`).
        await page.gotoApp(ALERTS_APP, {
          params: {
            timeline: timelineParamFor(alert),
            [LEGACY_TIMELINE_FLYOUT_URL_PARAM]: encode({
              right: {
                id: 'document-details-right',
                params: { id: alert.id, indexName: alert.index, scopeId: TIMELINE_SCOPE_ID },
              },
            }),
          },
        });

        await expect(timelinePage.panel).toBeVisible({ timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(timelinePage.queryInput).toHaveValue(`_id: ${alert.id}`);
        await expect(documentFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_TIMELINE_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: the link writes neither `flyoutV2` nor `flyoutV2Timeline`, so a reload loses the
        // flyout. Two fixes are needed: right-only legacy links don't write the URL (#309316), and
        // the interop ignores Timeline's history key (B1, #309332). Once both land, assert
        // `getFlyoutV2Kinds(page.url(), FLYOUT_V2_TIMELINE_URL_PARAM)` is ['document'] and that
        // `flyoutV2` is empty.
      }
    );

    spaceTest(
      'a Timeline row opens the document flyout in the flyoutV2Timeline param, not flyoutV2',
      async ({ page, pageObjects }) => {
        const { documentFlyout, timelinePage } = pageObjects;
        await page.gotoApp(ALERTS_APP, { params: { timeline: timelineParamFor(alert) } });
        await expect(timelinePage.panel).toBeVisible({ timeout: FLYOUT_OPEN_TIMEOUT_MS });

        await timelinePage.rowExpandButton.click();
        await expect(documentFlyout.title).toContainText(ruleName);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url(), FLYOUT_V2_TIMELINE_URL_PARAM))
          .toStrictEqual(['document']);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual([]);

        // Escape closes the flyout and leaves Timeline open.
        await page.keyboard.press('Escape');
        await expect(documentFlyout.title).toBeHidden();
        await expect(timelinePage.panel).toBeVisible();
        await expect
          .poll(() => getFlyoutV2Kinds(page.url(), FLYOUT_V2_TIMELINE_URL_PARAM))
          .toStrictEqual([]);
      }
    );

    // FIXME: the `flyoutV2Timeline` restore runs outside Timeline's history group and ignores its
    // key (B1, fixed by #309332): after the reload the flyout's state is in `flyoutV2`, not
    // `flyoutV2Timeline`. Un-fixme once #309332 lands.
    spaceTest.fixme(
      'a reload with Timeline open restores the Timeline flyout above Timeline',
      async ({ page, pageObjects }) => {
        const { documentFlyout, timelinePage } = pageObjects;
        await page.gotoApp(ALERTS_APP, { params: { timeline: timelineParamFor(alert) } });
        await expect(timelinePage.panel).toBeVisible({ timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await timelinePage.rowExpandButton.click();
        await expect(documentFlyout.title).toContainText(ruleName);

        await page.reload();
        await expect(timelinePage.panel).toBeVisible({ timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(documentFlyout.title).toContainText(ruleName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url(), FLYOUT_V2_TIMELINE_URL_PARAM)).toStrictEqual([
          'document',
        ]);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );

    spaceTest(
      'with a page flyout open, Escape closes the Timeline flyout, then Timeline, and the page flyout stays',
      async ({ page, pageObjects }) => {
        const { documentFlyout, timelinePage } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);

        await timelinePage.open();
        await timelinePage.executeKQL(`_id: ${alert.id}`);
        await timelinePage.rowExpandButton.click();
        // The page flyout and the Timeline flyout show the same alert.
        await expect(documentFlyout.title).toHaveCount(2);
        await expect
          .poll(() => getFlyoutV2Kinds(page.url(), FLYOUT_V2_TIMELINE_URL_PARAM))
          .toStrictEqual(['document']);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);

        // First Escape: only the Timeline flyout closes.
        await page.keyboard.press('Escape');
        await expect(documentFlyout.title).toHaveCount(1);
        await expect(timelinePage.panel).toBeVisible();
        await expect
          .poll(() => getFlyoutV2Kinds(page.url(), FLYOUT_V2_TIMELINE_URL_PARAM))
          .toStrictEqual([]);

        // Second Escape: Timeline closes; the page flyout and its URL state stay.
        await page.keyboard.press('Escape');
        await expect(timelinePage.panel).toBeHidden();
        await expect(documentFlyout.title).toContainText(ruleName);
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['document']);
      }
    );
  }
);
