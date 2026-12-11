/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

/** A rule without an investigation guide: the overview says so instead of offering the guide. */
spaceTest.describe(
  'Document flyout v2 — Overview tab without an investigation guide',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ apiServices, browserAuth, scoutSpace }) => {
      const { sourceIndex } = await apiServices.prevalence.createPrevalenceFixture(scoutSpace.id);
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
      });
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, scoutSpace }) => {
      try {
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.prevalence.cleanupPrevalenceFixture(scoutSpace.id);
      }
    });

    spaceTest('the investigation guide block says the rule has none', async ({ pageObjects }) => {
      const { documentFlyout } = pageObjects;
      await documentFlyout.openForRule(ruleName);

      await expect(documentFlyout.investigationGuideSection).toContainText(
        "There's no investigation guide for this rule."
      );
      await expect(documentFlyout.investigationGuideButton).toHaveCount(0);
    });
  }
);
