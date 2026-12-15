/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../../fixtures';

const ORIGIN_ENTITY_ID = 'host:graph-ai-summary-origin';
const ORIGIN_HOST_NAME = 'graph-ai-summary-origin';
const PEER_ENTITY_ID = 'host:graph-ai-summary-peer';
const PEER_HOST_NAME = 'graph-ai-summary-peer';
const AI_SUMMARY_TEXT = 'Unusual outbound connections from this host to a rarely seen peer.';

// A single dash after `logs-` keeps the name clear of the `logs-*-*` data stream index template.
const getEntityIdFieldIndexName = (spaceId: string) =>
  `logs-entitygraphaisummary${spaceId.replace(/[^a-z0-9]/g, '')}`;

spaceTest.describe(
  'Entity graph - AI summary on the origin entity card',
  { tag: [...tags.stateful.classic] },
  () => {
    spaceTest.beforeAll(async ({ apiServices, esClient, scoutSpace }) => {
      // The graph's origin filter needs `entity.id` to be a known field of the security data view,
      // which only logs-* indices (not the entity store indices) can contribute here.
      await esClient.indices.create({
        index: getEntityIdFieldIndexName(scoutSpace.id),
        mappings: { properties: { entity: { properties: { id: { type: 'keyword' } } } } },
      });
      await apiServices.entityAnalytics.installEntityStoreV2(['host']);
      await apiServices.entityAnalytics.indexEntityStoreEntry(ORIGIN_ENTITY_ID, ORIGIN_HOST_NAME, {
        relationships: { communicates_with: [PEER_ENTITY_ID] },
      });
      await apiServices.entityAnalytics.indexEntityStoreEntry(PEER_ENTITY_ID, PEER_HOST_NAME);
      await apiServices.entityAnalytics.indexEntityAiSummary({
        entityId: ORIGIN_ENTITY_ID,
        highlights: [{ title: 'Network activity', text: AI_SUMMARY_TEXT }],
      });
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterAll(async ({ apiServices, esClient, scoutSpace }) => {
      await esClient.indices.delete({
        index: getEntityIdFieldIndexName(scoutSpace.id),
        ignore_unavailable: true,
      });
      await apiServices.entityAnalytics.deleteEntityAiSummaries([ORIGIN_ENTITY_ID]);
      await apiServices.entityAnalytics.deleteEntityStoreEntries([
        ORIGIN_ENTITY_ID,
        PEER_ENTITY_ID,
      ]);
      await apiServices.entityAnalytics.uninstallEntityStoreV2(['host']);
    });

    spaceTest(
      'shows the AI summary only on the origin card and opens the entity details from it',
      async ({ pageObjects }) => {
        const { entityGraph } = pageObjects;

        await spaceTest.step('the non-interactive graph preview shows no summary', async () => {
          await entityGraph.navigateToHostFlyout(ORIGIN_ENTITY_ID, ORIGIN_HOST_NAME);
          await entityGraph.expandVisualizations();
          await expect(
            entityGraph.previewEntityNodes.filter({ hasText: ORIGIN_HOST_NAME })
          ).toBeVisible();
          await expect(entityGraph.aiSummary(entityGraph.previewEntityNodes)).toBeHidden();
        });

        await spaceTest.step('open the graph tool from the graph preview', async () => {
          await entityGraph.openGraphTool();
        });

        const originCard = entityGraph.entityNode(ORIGIN_HOST_NAME);
        const peerCard = entityGraph.entityNode(PEER_HOST_NAME);

        await spaceTest.step('the origin card shows the seeded summary', async () => {
          await expect(originCard).toBeVisible();
          await expect(entityGraph.aiSummary(originCard)).toContainText(AI_SUMMARY_TEXT);
        });

        await spaceTest.step('a non-origin card has no summary', async () => {
          await expect(peerCard).toBeVisible();
          await expect(entityGraph.aiSummary(peerCard)).toBeHidden();
        });

        await spaceTest.step('"View full summary" opens the entity flyout', async () => {
          await entityGraph.aiSummaryViewDetailsLink(originCard).click();
          // The entity flyout that the graph was opened from stays open underneath: a second host
          // flyout for the origin entity is stacked on top of it.
          await expect(
            entityGraph.hostPanelHeader.filter({ hasText: ORIGIN_HOST_NAME })
          ).toHaveCount(2);
        });
      }
    );
  }
);
