/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import type { RulesApiService } from '../../../common/services/rules_api_service';
import { buildAlertEvent, buildCreateRuleData, test, testData } from '../fixtures';

const RULE_NAME = 'scout-tags-filter-rule';
const RULE_TAG = 'scout-tags-filter-rule-tag';
const ALERT_TAG = 'scout-tags-filter-alert-tag';
const OTHER_RULE_ID = 'scout-tags-filter-other-rule';
const RULE_TAGGED_EPISODE_ID = 'scout-tags-filter-episode-rule-tag';
const ALERT_TAGGED_EPISODE_ID = 'scout-tags-filter-episode-alert-tag';
const UNTAGGED_EPISODE_ID = 'scout-tags-filter-episode-untagged';
// The rule only carries the tags; its query never matches so it never writes events of its own.
const MISSING_SOURCE_INDEX = 'scout-tags-filter-missing-source';

/*
 * The Tags filter matches an alert by its own tags or by the tags of its rule. One seeded alert
 * is tagged only through its rule, another only on the alert, and a third not at all.
 */
test.describe('Alerts page - tags filter', { tag: testData.UI_TAG }, () => {
  let ruleId = '';

  const deleteTaggedRule = async (rules: RulesApiService): Promise<void> => {
    await rules.deleteByQuery({ filter: `metadata.name: "${RULE_NAME}"`, force: true });
  };

  test.beforeAll(async ({ apiServices }) => {
    await deleteTaggedRule(apiServices.alertingV2.rules);
    await apiServices.alertingV2.ruleEvents.cleanUp({ ruleId: OTHER_RULE_ID });
    await apiServices.alertingV2.alertActionsEvents.cleanUp({ ruleId: OTHER_RULE_ID });

    const rule = await apiServices.alertingV2.rules.create(
      buildCreateRuleData({
        metadata: { name: RULE_NAME, tags: [RULE_TAG] },
        query: { base: `FROM ${MISSING_SOURCE_INDEX} | LIMIT 1` },
      })
    );
    ruleId = rule.id;

    const now = new Date().toISOString();
    await apiServices.alertingV2.ruleEvents.seed([
      buildAlertEvent({
        '@timestamp': now,
        rule: { id: ruleId, version: 1 },
        group_hash: `${RULE_TAGGED_EPISODE_ID}-group`,
        alert: { id: RULE_TAGGED_EPISODE_ID, status: 'active' },
      }),
      buildAlertEvent({
        '@timestamp': now,
        rule: { id: OTHER_RULE_ID, version: 1 },
        group_hash: `${ALERT_TAGGED_EPISODE_ID}-group`,
        alert: { id: ALERT_TAGGED_EPISODE_ID, status: 'active' },
      }),
      buildAlertEvent({
        '@timestamp': now,
        rule: { id: OTHER_RULE_ID, version: 1 },
        group_hash: `${UNTAGGED_EPISODE_ID}-group`,
        alert: { id: UNTAGGED_EPISODE_ID, status: 'active' },
      }),
    ]);
    await apiServices.alertingV2.alertActionsEvents.seed([
      {
        '@timestamp': now,
        last_series_event_timestamp: now,
        actor: { type: 'user' },
        action_type: 'tag',
        alert_id: ALERT_TAGGED_EPISODE_ID,
        group_hash: `${ALERT_TAGGED_EPISODE_ID}-group`,
        rule_id: OTHER_RULE_ID,
        tags: [ALERT_TAG],
        space_id: 'default',
        source: 'scout-test',
      },
    ]);
  });

  test.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsAdmin();
    await pageObjects.alertEpisodesList.goto();
    await expect(pageObjects.alertEpisodesList.tableToolbar).toBeVisible({
      timeout: testData.UI_SLOW_RENDER_TIMEOUT_MS,
    });
  });

  test.afterAll(async ({ apiServices }) => {
    if (ruleId) {
      await apiServices.alertingV2.ruleEvents.cleanUp({ ruleId });
    }
    await apiServices.alertingV2.ruleEvents.cleanUp({ ruleId: OTHER_RULE_ID });
    await apiServices.alertingV2.alertActionsEvents.cleanUp({ ruleId: OTHER_RULE_ID });
    await deleteTaggedRule(apiServices.alertingV2.rules);
  });

  test('a rule tag selects the alerts of the rules that carry it', async ({ pageObjects }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.openTagsFilter();
    await alertEpisodesList.selectTagFilterOption(RULE_TAG);
    await alertEpisodesList.closeTagsFilter();

    await expect(alertEpisodesList.itemCount).toHaveText(/^Showing(?: first)? 1 alert$/, {
      timeout: testData.UI_SLOW_RENDER_TIMEOUT_MS,
    });
    await expect(alertEpisodesList.ruleNameLink(RULE_NAME)).toBeVisible();
  });

  test('a rule tag and an alert tag together select the alerts matching either', async ({
    pageObjects,
  }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.openTagsFilter();
    await alertEpisodesList.selectTagFilterOption(RULE_TAG);
    await alertEpisodesList.selectTagFilterOption(ALERT_TAG);
    await alertEpisodesList.closeTagsFilter();

    await expect(alertEpisodesList.itemCount).toHaveText(/^Showing(?: first)? 2 alerts$/, {
      timeout: testData.UI_SLOW_RENDER_TIMEOUT_MS,
    });
  });
});
