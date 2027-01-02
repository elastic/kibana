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
  'Add and edit exception items from rule details',
  { tag: [...tags.stateful.classic] },
  () => {
    let sourceIndex: string;
    let ruleId: string;

    spaceTest.beforeAll(async ({ esClient, scoutSpace }) => {
      sourceIndex = getSourceIndexName(scoutSpace.id);
      await createSourceIndex(esClient, sourceIndex);
    });

    spaceTest.beforeEach(
      async ({ browserAuth, apiServices, kbnClient, kbnUrl, pageObjects, scoutSpace }) => {
        const { id, listId } = await createExceptionListWithItem({
          kbnClient,
          spaceId: scoutSpace.id,
        });
        const rule = await apiServices.detectionRule.createCustomQueryRule({
          index: [sourceIndex],
          enabled: false,
          name: `Add and edit exception items ${scoutSpace.id}`,
          description: 'Rule that hosts the exception items of the add and edit tests',
          risk_score: 1,
          rule_id: `add-edit-exception-items-${scoutSpace.id}`,
          severity: 'low',
          type: 'query',
          query: 'agent.name:*',
          from: 'now-6m',
          exceptions_list: [{ id, list_id: listId, type: 'detection', namespace_type: 'single' }],
        });
        ruleId = rule.id;

        await browserAuth.loginWithCustomRole(getRuleExceptionsRole(scoutSpace.id));
        await pageObjects.ruleDetailsPage.goto({
          kbnUrl,
          spaceId: scoutSpace.id,
          ruleId,
          tab: 'rule_exceptions',
        });
        await expect(pageObjects.ruleExceptionsTabPage.itemNames).toHaveText(EXISTING_ITEM_NAME);
      }
    );

    spaceTest.afterEach(async ({ apiServices, kbnClient, scoutSpace }) => {
      await apiServices.detectionRule.deleteAll();
      await deleteExceptionList({ kbnClient, spaceId: scoutSpace.id });
    });

    spaceTest.afterAll(async ({ esClient }) => {
      await esClient.indices.delete({ index: sourceIndex, ignore_unavailable: true });
    });

    spaceTest('edits the name and the condition of an item', async ({ pageObjects }) => {
      const { ruleExceptionsTabPage: viewer, addExceptionFlyoutPage: flyout } = pageObjects;
      const editedName = 'Exception item-EDITED';

      await expect(viewer.items).toHaveCount(1);
      await expect(viewer.itemConditions).toHaveText(/unique_value\.test\s*is one of\s*foo/);

      await viewer.openEditFlyout(EXISTING_ITEM_NAME);
      await flyout.setExceptionName(editedName);

      // The condition of the item fills the builder
      await expect.poll(() => flyout.getConditionFields()).toStrictEqual(['unique_value.test']);

      await flyout.fillConditionEntry({
        entryIndex: 0,
        field: 'agent.name',
        operator: 'is',
        value: 'foo',
      });
      await flyout.submitEdit();

      await expect(viewer.items).toHaveCount(1);
      await expect(viewer.itemNames).toHaveText(editedName);
      await expect(viewer.itemConditions).toHaveText(/agent\.name\s*IS\s*foo/);
    });

    spaceTest('adds an item to a shared exception list', async ({ pageObjects }) => {
      const { ruleExceptionsTabPage: viewer, addExceptionFlyoutPage: flyout } = pageObjects;

      await expect(viewer.items).toHaveCount(1);

      await viewer.addExceptionFromHeaderButton.click();
      await flyout.waitForVisible();
      await flyout.fillConditionEntry({
        entryIndex: 0,
        field: 'agent.name',
        operator: 'is',
        value: 'foo',
      });

      // The name is required
      await expect(flyout.submitButton).toBeDisabled();
      await flyout.setExceptionName('My item name');
      await expect(flyout.submitButton).toBeEnabled();

      await flyout.selectAddToSharedLists();
      await flyout.sharedListSwitches.click();

      await flyout.submit();

      await expect(viewer.items).toHaveCount(2);
    });

    spaceTest('adds an item to the rule only', async ({ pageObjects }) => {
      const { ruleExceptionsTabPage: viewer, addExceptionFlyoutPage: flyout } = pageObjects;

      await expect(viewer.items).toHaveCount(1);

      await viewer.addExceptionFromHeaderButton.click();
      await flyout.waitForVisible();
      await flyout.fillConditionEntry({
        entryIndex: 0,
        field: 'agent.name',
        operator: 'is',
        value: 'foo',
      });

      await expect(flyout.submitButton).toBeDisabled();
      await flyout.setExceptionName('My item name');

      await flyout.selectAddToRule();

      await flyout.submit();

      await expect(viewer.items).toHaveCount(2);
    });
  }
);
