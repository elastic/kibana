/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { AUDITBEAT_ARCHIVE_INDEX } from '../../../fixtures';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2 } from '../../../fixtures/alerts';

const ALERTS_APP = 'security/alerts';
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_RESTORE_TIMEOUT_MS = 30_000;

/**
 * The rule flyout for a rule that no longer exists: built from its alerts when there are some,
 * "Rule not found" otherwise. Both are reached through a `flyoutV2` URL, as a stale link would.
 */
spaceTest.describe(
  'Rule flyout v2 — deleted rule',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices }) => {
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
    });

    spaceTest(
      'a rule deleted after alerting shows the "Deleted rule" badge, with its name from the alerts',
      async ({ apiServices, page, pageObjects, scoutSpace }) => {
        const ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
        const { id: ruleId } = await apiServices.detectionRule.createCustomQueryRule({
          ...CUSTOM_QUERY_RULE,
          name: ruleName,
          index: [AUDITBEAT_ARCHIVE_INDEX],
        });
        await pageObjects.alertsTablePage.navigate();
        await pageObjects.alertsTablePage.waitForRuleAlert(ruleName);
        await apiServices.detectionRule.deleteAll();

        await page.gotoApp(ALERTS_APP, {
          params: { [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'rule', ruleId }]) },
        });
        const { ruleFlyout } = pageObjects;
        await expect(ruleFlyout.deletedRuleBadge).toBeVisible({
          timeout: FLYOUT_RESTORE_TIMEOUT_MS,
        });
        // The title of a deleted rule isn't a link, so it isn't `ruleFlyout.title`.
        await expect(ruleFlyout.root).toContainText(ruleName);
        await expect(ruleFlyout.titleLink).toBeHidden();
      }
    );

    spaceTest(
      'a rule id with neither a rule nor alerts shows "Rule not found"',
      async ({ page, pageObjects }) => {
        await page.gotoApp(ALERTS_APP, {
          params: {
            [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([
              // A valid UUID: the rules API answers 400, not 404, to anything else.
              { kind: 'rule', ruleId: randomUUID() },
            ]),
          },
        });
        await expect(pageObjects.ruleFlyout.notFound).toBeVisible({
          timeout: FLYOUT_RESTORE_TIMEOUT_MS,
        });
        await expect(pageObjects.ruleFlyout.deletedRuleBadge).toBeHidden();
      }
    );
  }
);
