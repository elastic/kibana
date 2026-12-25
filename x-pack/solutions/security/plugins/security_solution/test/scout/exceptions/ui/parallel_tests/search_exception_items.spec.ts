/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getRuleExceptionsRole } from '../fixtures/rule_exceptions_role';
import {
  EXISTING_ITEM_NAME,
  createExceptionListWithItem,
  createSourceIndex,
  deleteExceptionList,
  getSourceIndexName,
} from '../fixtures/rule_exceptions_setup';

spaceTest.describe(
  'Search exception items from rule details',
  { tag: [...tags.stateful.classic] },
  () => {
    let sourceIndex: string;
    let ruleId: string;

    spaceTest.beforeAll(async ({ esClient, apiServices, kbnClient, scoutSpace }) => {
      sourceIndex = getSourceIndexName(scoutSpace.id);
      await createSourceIndex(esClient, sourceIndex);
      const { id, listId } = await createExceptionListWithItem({
        kbnClient,
        spaceId: scoutSpace.id,
      });
      const rule = await apiServices.detectionRule.createCustomQueryRule({
        index: [sourceIndex],
        enabled: false,
        name: `Search exception items ${scoutSpace.id}`,
        description: 'Rule that hosts the exception item of the search test',
        risk_score: 1,
        rule_id: `search-exception-items-${scoutSpace.id}`,
        severity: 'low',
        type: 'query',
        query: 'agent.name:*',
        from: 'now-6m',
        exceptions_list: [{ id, list_id: listId, type: 'detection', namespace_type: 'single' }],
      });
      ruleId = rule.id;
    });

    spaceTest.afterAll(async ({ esClient, apiServices, kbnClient, scoutSpace }) => {
      await apiServices.detectionRule.deleteAll();
      await deleteExceptionList({ kbnClient, spaceId: scoutSpace.id });
      await esClient.indices.delete({ index: sourceIndex, ignore_unavailable: true });
    });

    spaceTest(
      'shows the items that match the typed search',
      async ({ browserAuth, kbnUrl, pageObjects, scoutSpace }) => {
        const { ruleDetailsPage, ruleExceptionsTabPage: viewer } = pageObjects;

        await browserAuth.loginWithCustomRole(getRuleExceptionsRole(scoutSpace.id));
        await ruleDetailsPage.goto({
          kbnUrl,
          spaceId: scoutSpace.id,
          ruleId,
          tab: 'rule_exceptions',
        });
        await expect(viewer.itemNames).toHaveText(EXISTING_ITEM_NAME);

        await spaceTest.step('searching for a value of the item keeps the item', async () => {
          await viewer.search('foo');
          await expect(viewer.items).toHaveCount(1);
        });

        await spaceTest.step(
          'searching for a value that no item has shows no results',
          async () => {
            await viewer.search('abc');
            await expect(viewer.noSearchResultsPrompt).toBeVisible();
            await expect(viewer.items).toHaveCount(0);
          }
        );

        await spaceTest.step('searching again brings the item back', async () => {
          await viewer.search('foo');
          await expect(viewer.items).toHaveCount(1);
          await expect(viewer.noSearchResultsPrompt).toBeHidden();
        });
      }
    );
  }
);
