/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, THREAT_INDICATOR_IP } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

const THREAT_INDEX_SETTING = 'securitySolution:defaultThreatIndex';

// `endgame-*` is in the default security data view; a per-space index keeps workers apart.
const indicatorIndex = (spaceId: string) =>
  `endgame-scout-ioc-read-only-${spaceId.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
const feedName = (spaceId: string) => `Scout IOC read-only feed ${spaceId}`;

/**
 * The IOC flyout for a `viewer`: it opens from the Intelligence page, and its Take action menu
 * offers no write. Investigate in Timeline stays, since it writes nothing.
 */
spaceTest.describe(
  'IOC flyout v2 — read-only',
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

    spaceTest.afterAll(async ({ esClient, scoutSpace }) => {
      await esClient.indices.delete({
        index: indicatorIndex(scoutSpace.id),
        ignore_unavailable: true,
      });
      await scoutSpace.uiSettings.unset(THREAT_INDEX_SETTING);
    });

    spaceTest(
      'as a viewer, the IOC flyout opens and Add to case is disabled',
      async ({ browserAuth, pageObjects, scoutSpace }) => {
        await browserAuth.loginAsSecurityRole('viewer');
        const { iocFlyout } = pageObjects;
        await iocFlyout.navigateToIndicatorsPage();
        await iocFlyout.indicatorsTableOpenButton(feedName(scoutSpace.id)).click();
        await expect(iocFlyout.indicatorName).toHaveText(THREAT_INDICATOR_IP);

        await iocFlyout.takeActionButton.click();
        await expect(iocFlyout.investigateInTimelineItem).toBeEnabled();
        await expect(iocFlyout.addToCaseItem).toBeDisabled();
        // An IP indicator can't be block-listed, whatever the role.
        await expect(iocFlyout.addToBlockListItem).toBeDisabled();
      }
    );
  }
);
