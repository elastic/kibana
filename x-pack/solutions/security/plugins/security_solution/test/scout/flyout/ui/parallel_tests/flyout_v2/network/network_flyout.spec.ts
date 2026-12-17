/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Scout UI test for the flyout_v2 network flyout.
 *
 * Entry path: Alerts page → alerts table source.ip cell → click the IP → the network flyout opens.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE, NETWORK_SOURCE_IP } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { LEGACY_FLYOUT_URL_PARAM, getFlyoutV2Kinds } from '../../../fixtures/alerts';
import {
  OBSERVED_NETWORK,
  deleteObservedEvent,
  indexObservedNetworkEvent,
} from '../../../fixtures/observed_events';

// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

// Failing: See https://github.com/elastic/kibana/issues/306669
spaceTest.describe.skip(
  'Network flyout v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, esClient, scoutSpace }) => {
      // Index a source event carrying `source.ip` and scope the rule to that index, so the alert
      // deterministically renders an IP cell (and isn't affected by other parallel-worker data).
      const { sourceIndex } = await apiServices.network.createNetworkFixture(scoutSpace.id);

      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      // The overview reads the default data view, which doesn't include the rule's source index.
      await indexObservedNetworkEvent(esClient, scoutSpace.id, NETWORK_SOURCE_IP);
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, esClient, scoutSpace }) => {
      await deleteObservedEvent(esClient, scoutSpace.id);
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
      await apiServices.network.cleanupNetworkFixture(scoutSpace.id);
    });

    spaceTest(
      'clicking the source.ip value in the alerts table opens the network flyout v2',
      async ({ pageObjects }) => {
        await pageObjects.alertsTablePage.navigate({
          visibleColumns: ['kibana.alert.rule.name', 'source.ip'],
        });
        await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);

        // Click the IP value in the source.ip column.
        await pageObjects.alertsTablePage.clickNetworkIpCell(NETWORK_SOURCE_IP);

        // The network flyout opens, titled with the clicked IP.
        await pageObjects.networkFlyout.waitForNetworkFlyout();
        await expect(pageObjects.networkFlyout.title).toContainText(NETWORK_SOURCE_IP);
      }
    );

    spaceTest(
      'the network flyout is written to the URL, restored on reload and cleared on close',
      async ({ page, pageObjects }) => {
        const { alertsTablePage, networkFlyout } = pageObjects;
        await alertsTablePage.navigate({
          visibleColumns: ['kibana.alert.rule.name', 'source.ip'],
        });
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickNetworkIpCell(NETWORK_SOURCE_IP);
        await networkFlyout.waitForNetworkFlyout();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['network']);

        await page.reload();
        await expect(networkFlyout.title).toContainText(NETWORK_SOURCE_IP, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['network']);

        await page.keyboard.press('Escape');
        await expect(networkFlyout.title).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );

    spaceTest(
      'a legacy network-details flyout link opens the network flyout',
      async ({ page, pageObjects }) => {
        const { networkFlyout } = pageObjects;
        await page.gotoApp('security/alerts', {
          params: {
            [LEGACY_FLYOUT_URL_PARAM]: `(right:(id:network-details,params:(ip:'${NETWORK_SOURCE_IP}',flowTarget:source)))`,
          },
        });

        await expect(networkFlyout.title).toContainText(NETWORK_SOURCE_IP, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect
          .poll(() => new URL(page.url()).searchParams.has(LEGACY_FLYOUT_URL_PARAM))
          .toBe(false);
        // FIXME: assert `flyoutV2` is ['network'] once #309316 lands (right-only legacy links).
      }
    );

    spaceTest(
      'the network flyout title links to the IP details page in a new tab',
      async ({ page, pageObjects }) => {
        const { networkFlyout } = pageObjects;
        await page.gotoApp('security/alerts', {
          params: {
            [LEGACY_FLYOUT_URL_PARAM]: `(right:(id:network-details,params:(ip:'${NETWORK_SOURCE_IP}',flowTarget:source)))`,
          },
        });
        await expect(networkFlyout.title).toContainText(NETWORK_SOURCE_IP, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(networkFlyout.titleLink).toHaveAttribute('target', '_blank');
        await expect(networkFlyout.titleLink).toHaveAttribute(
          'href',
          new RegExp(`/app/security/network/ip/${NETWORK_SOURCE_IP}/source`)
        );
      }
    );

    spaceTest(
      'the overview shows the location, autonomous system and host of the IP',
      async ({ pageObjects }) => {
        const { alertsTablePage, networkFlyout } = pageObjects;
        await alertsTablePage.navigate({
          visibleColumns: ['kibana.alert.rule.name', 'source.ip'],
        });
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickNetworkIpCell(NETWORK_SOURCE_IP);
        await networkFlyout.waitForNetworkFlyout();

        await expect(networkFlyout.root).toContainText(OBSERVED_NETWORK.city);
        await expect(networkFlyout.root).toContainText(OBSERVED_NETWORK.region);
        await expect(networkFlyout.root).toContainText(OBSERVED_NETWORK.asOrganization);
        await expect(networkFlyout.root).toContainText(`${OBSERVED_NETWORK.asNumber}`);
        await expect(networkFlyout.root).toContainText(OBSERVED_NETWORK.hostId);
        await expect(networkFlyout.hostNameLink(OBSERVED_NETWORK.hostName)).toBeVisible();
      }
    );

    spaceTest(
      'the overview host name opens the host flyout on top of the network flyout, and Back returns to it',
      async ({ page, pageObjects }) => {
        const { alertsTablePage, networkFlyout, hostFlyout } = pageObjects;
        await alertsTablePage.navigate({
          visibleColumns: ['kibana.alert.rule.name', 'source.ip'],
        });
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickNetworkIpCell(NETWORK_SOURCE_IP);
        await networkFlyout.waitForNetworkFlyout();

        // The host flyout opens as a new root of the network flyout's history group.
        await networkFlyout.hostNameLink(OBSERVED_NETWORK.hostName).click();
        await hostFlyout.waitForHostFlyout();
        await expect(hostFlyout.title).toHaveText(OBSERVED_NETWORK.hostName);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['host']);

        await hostFlyout.backButton.click();
        await expect(hostFlyout.header).toBeHidden();
        await expect(networkFlyout.title).toContainText(NETWORK_SOURCE_IP);
        // FIXME: Back doesn't write the flyout it returns to into `flyoutV2` (same FIXME as
        // `document/main/history.spec.ts`). Assert ['network'] once the Back write is fixed.
      }
    );

    spaceTest(
      'the source.ip value in the document flyout Table tab opens the network flyout, and Back returns to the document',
      async ({ page, pageObjects }) => {
        const { documentFlyout, networkFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.tableTab.click();
        await expect(documentFlyout.documentTable).toBeVisible();
        // The search filters on key events, which `fill` doesn't send.
        await documentFlyout.documentTableSearchInput.pressSequentially('source.ip');
        await documentFlyout.documentTableSearchInput.press('Enter');

        await documentFlyout.documentTableFieldLink('source.ip').click();
        await networkFlyout.waitForNetworkFlyout();
        await expect(networkFlyout.title).toContainText(NETWORK_SOURCE_IP);
        // The network flyout opens as a new root of the document flyout's history group.
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['network']);

        await networkFlyout.backButton.click();
        await expect(networkFlyout.title).toBeHidden();
        await expect(documentFlyout.title).toContainText(ruleName);
      }
    );
  }
);
