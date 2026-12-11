/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  spaceTest,
  tags,
  CUSTOM_QUERY_RULE,
  ELASTIC_INTERNAL_ORIGIN_HEADER,
  HOST_NAME,
  type KbnClient,
} from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2 } from '../../../../fixtures/alerts';
import { ENTITY_STORE_TYPES, indexStoreEntity } from '../../../../fixtures/entity_store';

const ALERTS_APP = 'security/alerts';
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
const MAINTAINERS_ROUTE = '/internal/security/entity_store/entity_maintainers';
const INTERNAL_HEADERS = { ...ELASTIC_INTERNAL_ORIGIN_HEADER, 'elastic-api-version': '2' };

/**
 * Runs the risk score maintainer once, in the space, and waits for it to finish. A run that
 * overlaps a scheduled one fails with a 500, so retry those.
 */
const runRiskScoring = async (kbnClient: KbnClient, spaceId: string) => {
  const basePath = `/s/${spaceId}${MAINTAINERS_ROUTE}`;
  await kbnClient.request({
    method: 'POST',
    path: `${basePath}/init`,
    headers: INTERNAL_HEADERS,
    body: {},
  });
  for (let attempt = 0; ; attempt++) {
    const { status } = await kbnClient.request({
      method: 'POST',
      path: `${basePath}/run/risk-score?sync=true`,
      headers: INTERNAL_HEADERS,
      body: {},
      ignoreErrors: [500],
    });
    if (status === 200 || attempt >= 5) {
      expect(status).toBe(200);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
};

/**
 * The host flyout's risk summary and the risk inputs tool, from a real risk score: an alert on a
 * host in the entity store, then a risk score maintainer run.
 *
 * Stateful classic only, like the other entity store specs.
 */
spaceTest.describe('Host flyout v2 — risk inputs', { tag: [...tags.stateful.classic] }, () => {
  let ruleName: string;
  let entityId: string;

  spaceTest.beforeAll(async ({ apiServices, esClient, kbnClient, scoutSpace }, testInfo) => {
    // Rule execution and the risk score run can be slow under parallel load.
    testInfo.setTimeout(testInfo.timeout + 180_000);
    await apiServices.entityAnalytics.installEntityStoreV2(ENTITY_STORE_TYPES);

    const { sourceIndex } = await apiServices.host.createHostFixture(scoutSpace.id);
    ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
    await apiServices.detectionRule.createCustomQueryRule({
      ...CUSTOM_QUERY_RULE,
      name: ruleName,
      index: [sourceIndex],
      risk_score: 70,
    });
    await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 120_000);

    entityId = await indexStoreEntity(esClient, scoutSpace.id, { type: 'host', name: HOST_NAME });
    await runRiskScoring(kbnClient, scoutSpace.id);
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsPlatformEngineer();
  });

  spaceTest.afterAll(async ({ apiServices, scoutSpace }) => {
    await apiServices.detectionRule.deleteAll();
    await apiServices.detectionAlerts.deleteAll();
    await apiServices.host.cleanupHostFixture(scoutSpace.id);
    await apiServices.entityAnalytics.uninstallEntityStoreV2(ENTITY_STORE_TYPES);
  });

  spaceTest(
    'the risk summary opens the risk inputs tool, which lists the alert; its row opens the alert as a child, and the tool title opens the host',
    async ({ page, pageObjects }) => {
      const { documentFlyout, hostFlyout } = pageObjects;
      await page.gotoApp(ALERTS_APP, {
        params: {
          [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName: HOST_NAME, entityId }]),
        },
      });
      await expect(hostFlyout.title).toHaveText(HOST_NAME, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

      await hostFlyout.riskInputsLink.click();
      await expect(hostFlyout.riskInputsTool).toBeVisible();
      await expect(hostFlyout.riskInputsTool).toContainText(ruleName);

      await hostFlyout.riskInputExpandButton(ruleName).click();
      await expect(documentFlyout.title).toContainText(ruleName);
      await page.keyboard.press('Escape');
      await expect(documentFlyout.title).toBeHidden();

      // The tool title opens the host as the tool's child, above the host the tool came from.
      await hostFlyout.riskInputsToolTitle.click();
      await expect(hostFlyout.title).toHaveText([HOST_NAME, HOST_NAME]);
      await expect(hostFlyout.riskInputsTool).toBeVisible();
    }
  );
});
