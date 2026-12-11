/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Scout UI tests for the flyout_v2 user entity flyout (main panel).
 *
 * Entry path: Alerts page → alerts table user.name cell → click the user → the user flyout opens.
 *
 * The test is intentionally limited to the alerts-table integration path. Component-level tests
 * cover the flyout's badges, sections, and footer actions.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE, USER_NAME } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import {
  OBSERVED_HOST_OS_NAME,
  OBSERVED_USER_DOMAIN,
  deleteObservedEvent,
  indexObservedEntityEvent,
} from '../../../../fixtures/observed_events';

const OBSERVED_USER_HOST_NAME = 'scout-user-observed-host';
const TIMELINE_OPEN_TIMEOUT_MS = 15_000;

spaceTest.describe(
  'User entity flyout v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, esClient, scoutSpace }, testInfo) => {
      // Rule execution can be slow under parallel load.
      testInfo.setTimeout(testInfo.timeout + 90_000);

      // Index a source event carrying `user.name` and scope the rule to that index, so the alert
      // deterministically renders a clickable user cell (and isn't affected by other workers' data).
      const { sourceIndex } = await apiServices.user.createUserFixture(scoutSpace.id);

      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 60_000);

      await indexObservedEntityEvent(esClient, scoutSpace.id, {
        hostName: OBSERVED_USER_HOST_NAME,
        userName: USER_NAME,
      });

      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, esClient, scoutSpace }) => {
      await deleteObservedEvent(esClient, scoutSpace.id);
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
      await apiServices.user.cleanupUserFixture(scoutSpace.id);
    });

    spaceTest('opens from the alerts table user cell', async ({ pageObjects }) => {
      const { alertsTablePage, userFlyout } = pageObjects;

      await alertsTablePage.navigate();
      await alertsTablePage.waitForRuleAlert(ruleName);

      await spaceTest.step('clicking the user.name value opens the user flyout', async () => {
        await alertsTablePage.clickUserNameCell(USER_NAME);
        await userFlyout.waitForUserFlyout();
      });

      await expect(userFlyout.title).toContainText(USER_NAME);
    });

    spaceTest(
      'without an entity store record, shows the observed attributes and the alerts count',
      async ({ pageObjects }) => {
        const { alertsTablePage, userFlyout } = pageObjects;
        await alertsTablePage.navigate();
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickUserNameCell(USER_NAME);
        await userFlyout.waitForUserFlyout();

        await expect(userFlyout.observedData).toContainText(OBSERVED_USER_DOMAIN);
        await expect(userFlyout.observedData).toContainText(OBSERVED_HOST_OS_NAME);
        await expect(userFlyout.alertsInsightCount).toHaveText('1');
      }
    );

    spaceTest(
      'Investigate in Timeline opens Timeline with a user.name query',
      async ({ pageObjects }) => {
        const { alertsTablePage, userFlyout, timelinePage } = pageObjects;
        await alertsTablePage.navigate();
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickUserNameCell(USER_NAME);
        await userFlyout.waitForUserFlyout();

        await userFlyout.investigateInTimeline();
        await expect(timelinePage.panel).toBeVisible({ timeout: TIMELINE_OPEN_TIMEOUT_MS });
        await expect(timelinePage.queryInput).toHaveValue(`user.name: "${USER_NAME}"`);
      }
    );
  }
);
