/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2 } from '../../../../fixtures/alerts';
import {
  ENTITY_STORE_TYPES,
  getStoreEntityCriticality,
  indexStoreEntity,
} from '../../../../fixtures/entity_store';

const ALERTS_APP = 'security/alerts';
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;

/**
 * The host, user and service flyouts of an entity that has an entity store v2 record: the store
 * badge and risk level, the summary grid, the Table tab and the asset criticality edit.
 *
 * Stateful classic only, like the Entity Analytics specs: every worker installs the entity store
 * in its space, which is slow.
 */
spaceTest.describe(
  'Entity flyouts v2 — entity store content',
  { tag: [...tags.stateful.classic] },
  () => {
    // Run-unique names, so a leftover record from an interrupted run can't match.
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

    spaceTest(
      'a host in the store shows the store badge, its risk level, the summary grid and the Table tab',
      async ({ esClient, page, pageObjects, scoutSpace }) => {
        const { entityStoreContent, hostFlyout } = pageObjects;
        const hostName = `scout-store-host-${runId}`;
        const entityId = await indexStoreEntity(esClient, scoutSpace.id, {
          type: 'host',
          name: hostName,
          risk: { score: 75, level: 'High' },
        });
        entityIds.push(entityId);

        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName, entityId }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(hostName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(hostFlyout.sourceBadge).toHaveText('Entity Store');
        await expect(hostFlyout.header).toContainText('Risk: High');
        await expect(entityStoreContent.entityIdCell).toContainText(entityId);
        await expect(entityStoreContent.criticalityBadge).toHaveText('Unassigned');

        await entityStoreContent.tableTab.click();
        await expect(entityStoreContent.tableContent).toContainText(entityId);
        await entityStoreContent.overviewTab.click();
        await expect(entityStoreContent.entityIdCell).toBeVisible();
      }
    );

    spaceTest(
      'editing the host asset criticality saves it to the store, and a reload shows it',
      async ({ esClient, page, pageObjects, scoutSpace }) => {
        const { entityStoreContent, hostFlyout } = pageObjects;
        const hostName = `scout-store-criticality-host-${runId}`;
        const entityId = await indexStoreEntity(esClient, scoutSpace.id, {
          type: 'host',
          name: hostName,
        });
        entityIds.push(entityId);

        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName, entityId }]),
          },
        });
        await expect(hostFlyout.title).toHaveText(hostName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });

        await entityStoreContent.setCriticality('High Impact');
        await expect(entityStoreContent.criticalityBadge).toHaveText('High Impact');
        await expect
          .poll(() => getStoreEntityCriticality(esClient, scoutSpace.id, entityId))
          .toBe('high_impact');

        await page.reload();
        await expect(hostFlyout.title).toHaveText(hostName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(entityStoreContent.criticalityBadge).toHaveText('High Impact');
      }
    );

    spaceTest(
      'a user in the store shows the store badge and the summary grid',
      async ({ esClient, page, pageObjects, scoutSpace }) => {
        const { entityStoreContent, userFlyout } = pageObjects;
        const userName = `scout-store-user-${runId}`;
        const entityId = await indexStoreEntity(esClient, scoutSpace.id, {
          type: 'user',
          name: userName,
          hostId: `scout-store-user-host-${runId}`,
        });
        entityIds.push(entityId);

        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'user', userName, entityId }]),
          },
        });
        await expect(userFlyout.title).toHaveText(userName, { timeout: FLYOUT_OPEN_TIMEOUT_MS });
        await expect(userFlyout.sourceBadge).toHaveText('Entity Store');
        await expect(entityStoreContent.entityIdCell).toContainText(entityId);
      }
    );

    spaceTest(
      'a service in the store shows its risk level, and editing its asset criticality persists across a reload',
      async ({ esClient, page, pageObjects, scoutSpace }) => {
        const { entityStoreContent, serviceFlyout } = pageObjects;
        const serviceName = `scout-store-service-${runId}`;
        const entityId = await indexStoreEntity(esClient, scoutSpace.id, {
          type: 'service',
          name: serviceName,
          risk: { score: 40, level: 'Moderate' },
        });
        entityIds.push(entityId);

        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'service', serviceName, entityId }]),
          },
        });
        await expect(serviceFlyout.title).toHaveText(serviceName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(serviceFlyout.sourceBadge).toHaveText('Entity Store');
        await expect(serviceFlyout.header).toContainText('Risk: Moderate');
        // The last seen date is only shown for an entity that isn't in the store.
        await expect(serviceFlyout.lastSeen).toBeHidden();

        await entityStoreContent.setCriticality('Low Impact');
        await expect
          .poll(() => getStoreEntityCriticality(esClient, scoutSpace.id, entityId))
          .toBe('low_impact');

        await page.reload();
        await expect(serviceFlyout.title).toHaveText(serviceName, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(entityStoreContent.criticalityBadge).toHaveText('Low Impact');
      }
    );
  }
);
