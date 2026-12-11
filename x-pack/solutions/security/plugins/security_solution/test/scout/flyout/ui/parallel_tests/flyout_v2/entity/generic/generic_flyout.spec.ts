/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, type ScoutPage } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2, getFlyoutV2Kinds } from '../../../../fixtures/alerts';
import { ENTITY_STORE_TYPES, indexStoreEntity } from '../../../../fixtures/entity_store';

const ALERTS_APP = 'security/alerts';
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
const ENTITY_TYPE = 'Storage bucket';
const ENTITY_SUB_TYPE = 'GCP Bucket';

/**
 * The generic entity flyout reads one entity store v2 record, so it needs the store installed and a
 * generic record in it. Opened by URL: its UI entry points (the asset inventory page and the graph)
 * are covered by Entity Analytics' Cypress and the graph FTR suites.
 *
 * Stateful classic only, like the other entity store specs: every worker installs the store in its
 * space, which is slow.
 */
spaceTest.describe('Generic entity flyout v2', { tag: [...tags.stateful.classic] }, () => {
  // Run-unique names: the flyout searches `entities-latest-*`, every space's records.
  const runId = Date.now();
  const entityIds: string[] = [];

  spaceTest.beforeAll(async ({ apiServices }) => {
    await apiServices.entityAnalytics.installEntityStoreV2(ENTITY_STORE_TYPES);
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsPlatformEngineer();
  });

  spaceTest.afterEach(async ({ apiServices }) => {
    await apiServices.entityAnalytics.deleteEntityStoreEntries(entityIds.splice(0));
  });

  spaceTest.afterAll(async ({ apiServices }) => {
    await apiServices.entityAnalytics.uninstallEntityStoreV2(ENTITY_STORE_TYPES);
  });

  const openGenericFlyout = (page: ScoutPage, entityId: string) =>
    page.gotoApp(ALERTS_APP, {
      params: {
        [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([
          { kind: 'genericEntity', entityId, scopeId: 'alerts-page' },
        ]),
      },
    });

  spaceTest(
    'a genericEntity flyoutV2 URL opens the flyout with the record, restored on reload and cleared on close',
    async ({ esClient, page, pageObjects, scoutSpace }) => {
      const { genericFlyout } = pageObjects;
      const name = `scout-generic-bucket-${runId}`;
      const entityId = await indexStoreEntity(esClient, scoutSpace.id, {
        type: 'generic',
        name,
        entityType: ENTITY_TYPE,
        subType: ENTITY_SUB_TYPE,
      });
      entityIds.push(entityId);

      await openGenericFlyout(page, entityId);
      await expect(genericFlyout.title).toHaveText(name, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
      await expect(genericFlyout.header).toContainText(entityId);
      await expect(genericFlyout.header).toContainText(ENTITY_TYPE);
      await expect(genericFlyout.header).toContainText(ENTITY_SUB_TYPE);
      await expect(genericFlyout.footer).toBeVisible();
      expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['genericEntity']);

      await page.reload();
      await expect(genericFlyout.title).toHaveText(name, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

      await page.keyboard.press('Escape');
      await expect(genericFlyout.header).toBeHidden();
      await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
    }
  );

  spaceTest(
    'editing the asset criticality saves it, and a reload shows it',
    async ({ esClient, page, pageObjects, scoutSpace }) => {
      const { genericFlyout } = pageObjects;
      const name = `scout-generic-criticality-${runId}`;
      const entityId = await indexStoreEntity(esClient, scoutSpace.id, {
        type: 'generic',
        name,
        entityType: ENTITY_TYPE,
        subType: ENTITY_SUB_TYPE,
      });
      entityIds.push(entityId);

      await openGenericFlyout(page, entityId);
      await expect(genericFlyout.title).toHaveText(name, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
      await expect(genericFlyout.criticalityLevel).toHaveText('Unassigned');

      await genericFlyout.setCriticality('Medium Impact');
      await expect(genericFlyout.criticalityLevel).toHaveText('Medium Impact');

      await page.reload();
      await expect(genericFlyout.title).toHaveText(name, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
      await expect(genericFlyout.criticalityLevel).toHaveText('Medium Impact');
    }
  );
});
