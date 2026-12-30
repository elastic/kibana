/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import type { RulesApiService } from '../../../common/services/rules_api_service';
import { buildAlertEvent, buildCreateRuleData, test, testData } from '../fixtures';

const RULE_NAME_PREFIX = 'scout-tags-filter';
const RULE_TAG = 'scout-tags-filter-rule-tag';
const ALERT_TAG = 'scout-tags-filter-alert-tag';
// Carried by a rule without alerts, so the picker only offers it through the rule tag search.
const SEARCH_ONLY_RULE_NAME = `${RULE_NAME_PREFIX}-search-only`;
const SEARCH_ONLY_RULE_TAG = 'Scout-Tags-Filter-Search-Only';
// The rules only carry names and tags; their query never matches so they write no events of their own.
const MISSING_SOURCE_INDEX = 'scout-tags-filter-missing-source';

/*
 * The Tags filter matches an alert by its own tags or by the tags of its rule. One seeded alert
 * is tagged only through its rule, another only on the alert, and a third not at all. Each alert
 * belongs to its own named rule so its row can be told apart by rule name.
 */
const SEEDED_ALERTS = {
  ruleTagged: { ruleName: `${RULE_NAME_PREFIX}-rule-tagged`, ruleTags: [RULE_TAG] },
  alertTagged: { ruleName: `${RULE_NAME_PREFIX}-alert-tagged`, ruleTags: [] },
  untagged: { ruleName: `${RULE_NAME_PREFIX}-untagged`, ruleTags: [] },
} as const;

test.describe('Alerts page - tags filter', { tag: testData.UI_TAG }, () => {
  const ruleIds: string[] = [];

  const deleteSeededRules = async (rules: RulesApiService): Promise<void> => {
    const nameFilter = [
      ...Object.values(SEEDED_ALERTS).map(({ ruleName }) => ruleName),
      SEARCH_ONLY_RULE_NAME,
    ]
      .map((ruleName) => `metadata.name: "${ruleName}"`)
      .join(' OR ');
    await rules.deleteByQuery({ filter: nameFilter, force: true });
  };

  test.beforeAll(async ({ apiServices }) => {
    const { rules, ruleEvents, alertActionsEvents } = apiServices.alertingV2;
    await deleteSeededRules(rules);

    const now = new Date().toISOString();
    const seededRuleIds: Record<keyof typeof SEEDED_ALERTS, string> = {
      ruleTagged: '',
      alertTagged: '',
      untagged: '',
    };
    for (const [key, { ruleName, ruleTags }] of Object.entries(SEEDED_ALERTS)) {
      const rule = await rules.create(
        buildCreateRuleData({
          metadata: { name: ruleName, ...(ruleTags.length ? { tags: [...ruleTags] } : {}) },
          query: { base: `FROM ${MISSING_SOURCE_INDEX} | LIMIT 1` },
        })
      );
      seededRuleIds[key as keyof typeof SEEDED_ALERTS] = rule.id;
      ruleIds.push(rule.id);
    }
    await rules.create(
      buildCreateRuleData({
        metadata: { name: SEARCH_ONLY_RULE_NAME, tags: [SEARCH_ONLY_RULE_TAG] },
        query: { base: `FROM ${MISSING_SOURCE_INDEX} | LIMIT 1` },
      })
    );

    await ruleEvents.seed(
      Object.entries(seededRuleIds).map(([key, ruleId]) =>
        buildAlertEvent({
          '@timestamp': now,
          rule: { id: ruleId, version: 1 },
          group_hash: `${ruleId}-${key}-group`,
          alert: { id: `${ruleId}-${key}`, status: 'active' },
        })
      )
    );
    await alertActionsEvents.seed([
      {
        '@timestamp': now,
        last_series_event_timestamp: now,
        actor: { type: 'user' },
        action_type: 'tag',
        alert_id: `${seededRuleIds.alertTagged}-alertTagged`,
        group_hash: `${seededRuleIds.alertTagged}-alertTagged-group`,
        rule_id: seededRuleIds.alertTagged,
        tags: [ALERT_TAG],
        space_id: 'default',
        source: 'scout-test',
      },
    ]);
  });

  test.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsAlertAndRuleViewer();
    await pageObjects.alertEpisodesList.goto();
    await expect(pageObjects.alertEpisodesList.tableToolbar).toBeVisible({
      timeout: testData.UI_SLOW_RENDER_TIMEOUT_MS,
    });
  });

  test.afterAll(async ({ apiServices }) => {
    const { rules, ruleEvents, alertActionsEvents } = apiServices.alertingV2;
    for (const ruleId of ruleIds) {
      await ruleEvents.cleanUp({ ruleId });
      await alertActionsEvents.cleanUp({ ruleId });
    }
    await deleteSeededRules(rules);
  });

  test('a rule tag selects the alerts of the rules that carry it', async ({ pageObjects }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.openTagsFilter();
    await alertEpisodesList.selectTagFilterOption(RULE_TAG);
    await alertEpisodesList.closeTagsFilter();

    await expect(alertEpisodesList.itemCount).toHaveText(/^Showing(?: first)? 1 alert$/, {
      timeout: testData.UI_SLOW_RENDER_TIMEOUT_MS,
    });
    await expect(alertEpisodesList.ruleNameLink(SEEDED_ALERTS.ruleTagged.ruleName)).toBeVisible();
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
    await expect(alertEpisodesList.ruleNameLink(SEEDED_ALERTS.ruleTagged.ruleName)).toBeVisible();
    await expect(alertEpisodesList.ruleNameLink(SEEDED_ALERTS.alertTagged.ruleName)).toBeVisible();
    await expect(alertEpisodesList.ruleNameLink(SEEDED_ALERTS.untagged.ruleName)).toHaveCount(0);
  });

  test('a search finds rule tags containing the text in any case', async ({ pageObjects }) => {
    const { alertEpisodesList } = pageObjects;

    await alertEpisodesList.openTagsFilter();
    await alertEpisodesList.searchTagsFilter('filter-search');

    await expect(alertEpisodesList.tagFilterOption(SEARCH_ONLY_RULE_TAG)).toBeVisible({
      timeout: testData.UI_SLOW_RENDER_TIMEOUT_MS,
    });
  });
});
