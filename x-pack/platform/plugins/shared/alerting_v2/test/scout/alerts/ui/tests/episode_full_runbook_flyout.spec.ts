/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout/ui';
import { RUNBOOK_ARTIFACT_TYPE } from '@kbn/alerting-v2-constants';
import { buildCreateRuleData, test, testData } from '../fixtures';

/* Unique per run, so runs that overlap on a shared deployment do not touch each other's data. */
const RUN_ID = randomUUID();
const SOURCE_INDEX = `test-alerting-v2-full-runbook-source-${RUN_ID}`;
const RULE_NAME_PREFIX = `scout-full-runbook-rule-${RUN_ID}`;

const RULES = [
  {
    name: `${RULE_NAME_PREFIX}-a`,
    host: 'host-full-runbook-a',
    runbook: 'Restart the checkout service',
  },
  {
    name: `${RULE_NAME_PREFIX}-b`,
    host: 'host-full-runbook-b',
    runbook: 'Drain the payments queue',
  },
] as const;

const [RULE_A, RULE_B] = RULES;

/*
 * The full runbook opens on top of the alert details, in their history group. The Jest
 * `EuiFlyout` ignores `session`, so these run against EUI's real flyout manager.
 */

test.describe('Alerts page - full runbook flyout', { tag: testData.UI_TAG }, () => {
  const ruleIds: string[] = [];

  test.beforeAll(async ({ apiServices }) => {
    await apiServices.alertingV2.sourceIndex.create({
      index: SOURCE_INDEX,
      mappings: {
        'host.name': { type: 'keyword' },
      },
    });
    await apiServices.alertingV2.sourceIndex.indexDocs({
      index: SOURCE_INDEX,
      docs: RULES.map(({ host }) => ({
        '@timestamp': new Date().toISOString(),
        'host.name': host,
      })),
    });

    for (const { name, host, runbook } of RULES) {
      const rule = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({
          metadata: { name },
          query: {
            base: `FROM ${SOURCE_INDEX} | WHERE host.name == "${host}" | STATS count = COUNT(*) BY host.name | WHERE count >= 1`,
          },
          artifacts: [
            { id: `${name}-runbook`, type: RUNBOOK_ARTIFACT_TYPE, data: { content: runbook } },
          ],
        })
      );
      ruleIds.push(rule.id);
      await apiServices.alertingV2.ruleRunner.waitForEvents(rule.id, 1, {
        episodeStatus: 'active',
      });
    }
  });

  test.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsAlertAndRuleViewer();
    const { alertEpisodesList } = pageObjects;
    await alertEpisodesList.goto();
    await expect(alertEpisodesList.pageContainer).toBeVisible();

    await alertEpisodesList.openEpisodeDetails(RULE_A.name);
    await expect(alertEpisodesList.episodeDetailsFlyout).toContainText(RULE_A.name);
    await alertEpisodesList.showFullRunbookLink.click();
    await expect(alertEpisodesList.fullRunbookFlyout).toContainText(RULE_A.runbook);
  });

  test.afterAll(async ({ apiServices }) => {
    try {
      for (const ruleId of ruleIds) {
        await apiServices.alertingV2.ruleEvents.cleanUp({ ruleId });
      }
    } finally {
      try {
        for (const ruleId of ruleIds) {
          await apiServices.alertingV2.rules.delete(ruleId);
        }
      } finally {
        await apiServices.alertingV2.sourceIndex.delete({ index: SOURCE_INDEX });
      }
    }
  });

  test('changing the shown alert closes the full runbook and keeps the details open', async ({
    pageObjects,
  }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.openEpisodeDetails(RULE_B.name);

    await expect(alertEpisodesList.fullRunbookFlyout).toBeHidden();
    await expect(alertEpisodesList.episodeDetailsFlyout).toBeVisible();
    await expect(alertEpisodesList.episodeDetailsFlyout).toContainText(RULE_B.name);
    await expect(alertEpisodesList.episodeDetailsFlyout).toContainText(RULE_B.runbook);

    await test.step('the full runbook reopens for the new alert', async () => {
      await alertEpisodesList.showFullRunbookLink.click();
      await expect(alertEpisodesList.fullRunbookFlyout).toContainText(RULE_B.runbook);
    });
  });

  test('Back returns from the full runbook to the same alert details', async ({ pageObjects }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.fullRunbookFlyoutBackButton.click();

    await expect(alertEpisodesList.fullRunbookFlyout).toBeHidden();
    await expect(alertEpisodesList.episodeDetailsFlyout).toBeVisible();
    await expect(alertEpisodesList.episodeDetailsFlyout).toContainText(RULE_A.name);
  });

  test('close on the full runbook closes its whole history group', async ({ pageObjects }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.fullRunbookFlyoutCloseButton.click();

    await expect(alertEpisodesList.fullRunbookFlyout).toBeHidden();
    await expect(alertEpisodesList.episodeDetailsFlyout).toBeHidden();
  });
});
