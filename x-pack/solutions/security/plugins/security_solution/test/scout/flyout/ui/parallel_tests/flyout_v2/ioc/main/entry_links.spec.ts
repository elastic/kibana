/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2, getFlyoutV2Kinds } from '../../../../fixtures/alerts';

const THREAT_INDEX_SETTING = 'securitySolution:defaultThreatIndex';
const FEED_NAME = 'Scout IOC flyout feed';
// A URL-restored flyout re-fetches the indicator once the whole page has loaded.
const FLYOUT_RESTORE_TIMEOUT_MS = 30_000;

// `endgame-*` is readable by the platform engineer and is in the default security data view, which
// the IOC URL restore searches.
const indicatorIndex = (spaceId: string) =>
  `endgame-scout-ioc-flyout-${spaceId.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;

/**
 * The IOC flyout's URL contract: a `flyoutV2` URL naming the indicator's `_id` and `_index` opens
 * the flyout, a reload re-fetches the indicator and reopens it, and closing clears the param.
 * Opening from the Intelligence page is covered separately.
 */
spaceTest.describe(
  'IOC flyout v2 — entry links',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
      const index = indicatorIndex(scoutSpace.id);
      await scoutSpace.uiSettings.set({ [THREAT_INDEX_SETTING]: [index] });
      await apiServices.threatIntelligence.createIndicators(index, [
        {
          feedName: FEED_NAME,
          dataset: 'ti_scout.indicator',
          timestamp: new Date().toISOString(),
        },
      ]);
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterAll(async ({ esClient, scoutSpace }) => {
      await esClient.indices.delete({
        index: indicatorIndex(scoutSpace.id),
        ignore_unavailable: true,
      });
      await scoutSpace.uiSettings.unset(THREAT_INDEX_SETTING);
    });

    spaceTest(
      'an IOC flyoutV2 URL opens the IOC flyout, restored on reload and cleared on close',
      async ({ esClient, page, pageObjects, scoutSpace }) => {
        const { iocFlyout } = pageObjects;
        const index = indicatorIndex(scoutSpace.id);
        const { hits } = await esClient.search({ index, size: 1, query: { match_all: {} } });
        const indicatorId = hits.hits[0]?._id;
        expect(indicatorId).toBeDefined();

        await page.gotoApp('security/threat_intelligence', {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([
              { kind: 'ioc', indicatorId: indicatorId as string, indicatorIndex: index },
            ]),
          },
        });
        await expect(iocFlyout.root).toContainText(FEED_NAME, {
          timeout: FLYOUT_RESTORE_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['ioc']);
        // FIXME: a URL-restored IOC flyout shows no indicator name and no highlighted fields. The
        // name is a runtime field (`threat.indicator.name`) of the Intelligence page's data view
        // (`use_ti_data_view.ts`), and the restore fetches the indicator through the default
        // security data view, which doesn't define it. Once fixed, assert
        // `iocFlyout.indicatorName` has THREAT_INDICATOR_IP here and after the reload.

        await page.reload();
        await expect(iocFlyout.root).toContainText(FEED_NAME, {
          timeout: FLYOUT_RESTORE_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['ioc']);

        await page.keyboard.press('Escape');
        await expect(iocFlyout.title).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );
  }
);
