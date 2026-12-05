/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, THREAT_INDICATOR_IP } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../../fixtures/alerts';

const THREAT_INDEX_SETTING = 'securitySolution:defaultThreatIndex';
const TIMELINE_OPEN_TIMEOUT_MS = 15_000;
// The case page fetches the attached indicator before it renders its name.
const CASE_ATTACHMENT_TIMEOUT_MS = 20_000;

// `endgame-*` is readable by the platform engineer and is in the default security data view.
const indicatorIndex = (spaceId: string) =>
  `endgame-scout-ioc-page-${spaceId.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
// A feed name per space, so the row to open is unique on the Intelligence page.
const feedName = (spaceId: string) => `Scout IOC page feed ${spaceId}`;

/**
 * The IOC flyout opened from its main entry point, a row of the Intelligence page, and its footer
 * actions.
 */
spaceTest.describe(
  'IOC flyout v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
      const index = indicatorIndex(scoutSpace.id);
      await scoutSpace.uiSettings.set({ [THREAT_INDEX_SETTING]: [index] });
      await apiServices.threatIntelligence.createIndicators(index, [
        {
          feedName: feedName(scoutSpace.id),
          dataset: 'ti_scout.indicator',
          timestamp: new Date().toISOString(),
        },
      ]);
    });

    spaceTest.beforeEach(async ({ browserAuth, pageObjects, scoutSpace }) => {
      await browserAuth.loginAsPlatformEngineer();
      const { iocFlyout } = pageObjects;
      await iocFlyout.navigateToIndicatorsPage();
      await iocFlyout.indicatorsTableOpenButton(feedName(scoutSpace.id)).click();
      await expect(iocFlyout.title).toBeVisible();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      await apiServices.cases.cleanup.deleteAllCases(scoutSpace.id);
    });

    spaceTest.afterAll(async ({ esClient, scoutSpace }) => {
      await esClient.indices.delete({
        index: indicatorIndex(scoutSpace.id),
        ignore_unavailable: true,
      });
      await scoutSpace.uiSettings.unset(THREAT_INDEX_SETTING);
    });

    spaceTest(
      'a row of the Intelligence page opens the IOC flyout for that indicator',
      async ({ pageObjects, scoutSpace }) => {
        const { iocFlyout } = pageObjects;
        await expect(iocFlyout.indicatorName).toHaveText(THREAT_INDICATOR_IP);
        await expect(iocFlyout.root).toContainText(feedName(scoutSpace.id));
      }
    );

    spaceTest(
      'Investigate in Timeline opens Timeline with the indicator',
      async ({ pageObjects }) => {
        const { iocFlyout, timelinePage } = pageObjects;
        await iocFlyout.investigateInTimeline();
        await expect(timelinePage.panel).toBeVisible({ timeout: TIMELINE_OPEN_TIMEOUT_MS });
        await expect(timelinePage.dataProviders).toContainText(THREAT_INDICATOR_IP);
      }
    );

    spaceTest(
      'Add to case attaches the indicator to a new case, whose attachment reopens the IOC flyout',
      async ({ apiServices, page, pageObjects, scoutSpace }) => {
        const { iocFlyout } = pageObjects;
        const caseTitle = `Scout IOC case ${Date.now()}`;
        await iocFlyout.addToNewCase(caseTitle);
        await expect(iocFlyout.caseAttachedToast).toContainText(caseTitle);

        const { data: cases } = await apiServices.cases.find(
          { search: caseTitle, searchFields: ['title'] },
          scoutSpace.id
        );
        expect(cases).toHaveLength(1);
        await iocFlyout.navigateToCase(cases[0].id);

        await expect(iocFlyout.caseAttachmentIndicatorName).toHaveText(THREAT_INDICATOR_IP, {
          timeout: CASE_ATTACHMENT_TIMEOUT_MS,
        });
        await iocFlyout.caseAttachmentIndicatorName.click();
        await expect(iocFlyout.indicatorName).toHaveText(THREAT_INDICATOR_IP);
        await expect(iocFlyout.root).toContainText(feedName(scoutSpace.id));
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['ioc']);
      }
    );
  }
);
