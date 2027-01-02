/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getRuleExceptionsRole } from '../fixtures/rule_exceptions_role';
import { createSourceIndex, getSourceIndexName } from '../fixtures/rule_exceptions_setup';

const ITEM_NAME = 'My item name';

/** Each document matches the rule query and the exception condition `agent.name is foo`. */
const indexSourceDocuments = async (esClient: EsClient, index: string, count: number) => {
  const response = await esClient.bulk({
    refresh: 'wait_for',
    operations: Array.from({ length: count }).flatMap(() => [
      { index: { _index: index } },
      { '@timestamp': new Date().toISOString(), agent: { name: 'foo' } },
    ]),
  });
  // `bulk` answers 200 even when an item fails, which would only show later as missing alerts
  if (response.errors) {
    throw new Error(`Indexing into "${index}" failed: ${JSON.stringify(response.items)}`);
  }
};

spaceTest.describe(
  'Close alerts when adding an exception from rule details',
  { tag: [...tags.stateful.classic] },
  () => {
    let sourceIndex: string;
    let ruleName: string;
    let ruleId: string;

    // Covers rule executions and the alerts that follow them
    spaceTest.setTimeout(5 * 60_000);

    spaceTest.beforeEach(async ({ esClient, apiServices, scoutSpace }) => {
      sourceIndex = getSourceIndexName(scoutSpace.id);
      ruleName = `Close alerts from rule exceptions ${scoutSpace.id}`;
      await createSourceIndex(esClient, sourceIndex);
      await indexSourceDocuments(esClient, sourceIndex, 3);

      const rule = await apiServices.detectionRule.createCustomQueryRule({
        index: [sourceIndex],
        enabled: true,
        name: ruleName,
        description: 'Rule whose alerts the exception of the test closes',
        risk_score: 1,
        rule_id: `close-alerts-rule-exceptions-${scoutSpace.id}`,
        severity: 'low',
        type: 'query',
        query: 'agent.name:*',
        from: 'now-1h',
        interval: '10s',
      });
      ruleId = rule.id;
      await apiServices.detectionAlerts.waitForAlerts(ruleName, 3, 120_000);
    });

    spaceTest.afterEach(async ({ esClient, apiServices }) => {
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
      await esClient.indices.delete({ index: sourceIndex, ignore_unavailable: true });
    });

    spaceTest(
      'closes the matching alerts and opens alerts again when the exception is removed',
      async ({ browserAuth, esClient, apiServices, kbnUrl, pageObjects, scoutSpace }) => {
        const {
          ruleDetailsPage,
          ruleExceptionsTabPage: viewer,
          addExceptionFlyoutPage: flyout,
        } = pageObjects;

        await spaceTest.step('add an exception to the rule that closes its alerts', async () => {
          await browserAuth.loginWithCustomRole(
            getRuleExceptionsRole(scoutSpace.id, { closeAlerts: true })
          );
          await ruleDetailsPage.goto({
            kbnUrl,
            spaceId: scoutSpace.id,
            ruleId,
            tab: 'rule_exceptions',
          });
          await expect(viewer.noExceptionsPrompt).toBeVisible();

          await ruleDetailsPage.addExceptionFromEmptyPromptButton.click();
          await flyout.waitForVisible();
          await flyout.fillConditionEntry({
            entryIndex: 0,
            field: 'agent.name',
            operator: 'is',
            value: 'foo',
          });
          await flyout.setExceptionName(ITEM_NAME);
          await flyout.selectAddToRule();

          // The rule has no shared lists, so the item cannot go to one
          await expect(flyout.addToSharedListsOption).toBeDisabled();

          await flyout.tickBulkClose();
          await flyout.submit();
          await expect(viewer.items).toHaveCount(1);
        });

        await spaceTest.step('the alerts of the rule are closed', async () => {
          await ruleDetailsPage.openAlertsTab();
          await expect(ruleDetailsPage.alertsTableEmptyState).toBeVisible();

          await ruleDetailsPage.closedAlertsFilterButton.click();
          await expect(ruleDetailsPage.alertsCount).toHaveText('3 alerts');
        });

        await spaceTest.step('remove the exception and index documents it excluded', async () => {
          await ruleDetailsPage.openExceptionsTab();
          await viewer.deleteItem(ITEM_NAME);
          await expect(viewer.noExceptionsPrompt).toBeVisible();

          await indexSourceDocuments(esClient, sourceIndex, 2);
        });

        await spaceTest.step('the new documents open alerts again', async () => {
          // The three alerts of the first run stay closed, so the rule adds only two
          await apiServices.detectionAlerts.waitForAlerts(ruleName, 5, 120_000);

          await ruleDetailsPage.openAlertsTab();
          await ruleDetailsPage.openAlertsFilterButton.click();
          await expect(ruleDetailsPage.alertsCount).toHaveText('2 alerts');
        });
      }
    );
  }
);
