/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../../fixtures/alerts';
import {
  OBSERVED_SERVICE,
  deleteObservedEvent,
  getObservedIndex,
  indexObservedServiceEvent,
} from '../../../../fixtures/observed_events';

const SERVICE_NAME = 'scout-observed-service';
const TIMELINE_OPEN_TIMEOUT_MS = 15_000;
// `service.name` isn't a default column of the alerts table.
const ALERTS_TABLE_COLUMNS = ['kibana.alert.rule.name', 'service.name'];

/**
 * The service flyout without an entity store record, opened from an alert's `service.name`. One
 * event carries the service: it is the rule's source and the observed data.
 */
spaceTest.describe(
  'Service entity flyout v2',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, esClient, scoutSpace }, testInfo) => {
      // Rule execution can be slow under parallel load.
      testInfo.setTimeout(testInfo.timeout + 90_000);

      await indexObservedServiceEvent(esClient, scoutSpace.id, SERVICE_NAME);
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [getObservedIndex(scoutSpace.id)],
      });
      await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 60_000);

      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, esClient, scoutSpace }) => {
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
      await deleteObservedEvent(esClient, scoutSpace.id);
    });

    spaceTest(
      'the service.name value in the alerts table opens the service flyout',
      async ({ page, pageObjects }) => {
        const { alertsTablePage, serviceFlyout } = pageObjects;
        await alertsTablePage.navigate({ columns: ALERTS_TABLE_COLUMNS });
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickServiceNameCell(SERVICE_NAME);

        await serviceFlyout.waitForServiceFlyout();
        await expect(serviceFlyout.title).toHaveText(SERVICE_NAME);
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['service']);
      }
    );

    spaceTest(
      'without an entity store record, the header shows the last seen date and the observed badge, and the observed attributes list the service fields',
      async ({ pageObjects }) => {
        const { alertsTablePage, serviceFlyout } = pageObjects;
        await alertsTablePage.navigate({ columns: ALERTS_TABLE_COLUMNS });
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickServiceNameCell(SERVICE_NAME);
        await serviceFlyout.waitForServiceFlyout();

        await expect(serviceFlyout.sourceBadge).toHaveText('Observed');
        await expect(serviceFlyout.lastSeen).not.toBeEmpty();
        await expect(serviceFlyout.observedData).toContainText(OBSERVED_SERVICE.id);
        await expect(serviceFlyout.observedData).toContainText(OBSERVED_SERVICE.environment);
      }
    );

    spaceTest(
      'Investigate in Timeline opens Timeline with a service.name query',
      async ({ pageObjects }) => {
        const { alertsTablePage, serviceFlyout, timelinePage } = pageObjects;
        await alertsTablePage.navigate({ columns: ALERTS_TABLE_COLUMNS });
        await alertsTablePage.waitForRuleAlert(ruleName);
        await alertsTablePage.clickServiceNameCell(SERVICE_NAME);
        await serviceFlyout.waitForServiceFlyout();

        await serviceFlyout.investigateInTimeline();
        await expect(timelinePage.panel).toBeVisible({ timeout: TIMELINE_OPEN_TIMEOUT_MS });
        await expect(timelinePage.queryInput).toHaveValue(`service.name: "${SERVICE_NAME}"`);
      }
    );
  }
);
