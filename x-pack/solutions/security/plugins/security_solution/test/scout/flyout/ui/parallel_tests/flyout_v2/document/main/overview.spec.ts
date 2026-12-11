/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  spaceTest,
  tags,
  CUSTOM_QUERY_RULE,
  PREVALENCE_HOST_NAME,
  PREVALENCE_USER_NAME,
} from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

const RULE_DESCRIPTION = 'Scout rule description for the document flyout overview';
const INVESTIGATION_GUIDE_HEADING = 'Scout triage steps';
const MITRE_TACTIC = {
  id: 'TA0002',
  name: 'Execution',
  reference: 'https://attack.mitre.org/tactics/TA0002/',
};
const MITRE_TECHNIQUE = {
  id: 'T1059',
  name: 'Command and Scripting Interpreter',
  reference: 'https://attack.mitre.org/techniques/T1059/',
};

/**
 * The document flyout Overview tab: the About section (rule description, MITRE ATT&CK, rule
 * summary), the investigation guide, the highlighted user link and the Insights overviews. The
 * alert comes from the prevalence fixture, which carries a host and a user.
 */
spaceTest.describe(
  'Document flyout v2 — Overview tab',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;
    let sourceIndex: string;

    spaceTest.beforeEach(async ({ apiServices, browserAuth, scoutSpace }) => {
      ({ sourceIndex } = await apiServices.prevalence.createPrevalenceFixture(scoutSpace.id));
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: [sourceIndex],
        description: RULE_DESCRIPTION,
        note: `## ${INVESTIGATION_GUIDE_HEADING}\n\nCheck the host.`,
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: MITRE_TACTIC,
            technique: [{ ...MITRE_TECHNIQUE, subtechnique: [] }],
          },
        ],
        investigation_fields: { field_names: ['host.name', 'user.name'] },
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

    spaceTest(
      'About shows the rule description and MITRE ATT&CK, and opens the rule summary',
      async ({ pageObjects }) => {
        const { documentFlyout, ruleFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        await expect(documentFlyout.ruleDescription).toHaveText(RULE_DESCRIPTION);
        await expect(documentFlyout.mitreAttackDetails).toContainText(MITRE_TACTIC.name);
        await expect(documentFlyout.mitreAttackDetails).toContainText(MITRE_TECHNIQUE.name);

        await documentFlyout.ruleSummaryButton.click();
        await ruleFlyout.waitForRuleFlyout();
        await expect(ruleFlyout.title).toContainText(ruleName);
      }
    );

    spaceTest(
      'the investigation guide button opens the guide with the rule note',
      async ({ pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        await documentFlyout.investigationGuideButton.click();

        await expect(documentFlyout.investigationGuideView).toContainText(
          INVESTIGATION_GUIDE_HEADING
        );
      }
    );

    spaceTest(
      'the highlighted user.name value opens the user child flyout',
      async ({ pageObjects }) => {
        const { documentFlyout, userFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        const userNameLink = documentFlyout.highlightedFieldChildLink('user.name');
        await expect(userNameLink).toContainText(PREVALENCE_USER_NAME);
        await userNameLink.click();

        await userFlyout.waitForUserFlyout();
        await expect(userFlyout.title).toContainText(PREVALENCE_USER_NAME);
      }
    );

    spaceTest(
      'Insights shows the entities, threat intelligence, correlations and prevalence overviews',
      async ({ pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        await documentFlyout.expandInsightsSection();

        await expect(documentFlyout.insightsEntitiesHostLink).toContainText(PREVALENCE_HOST_NAME);
        await expect(documentFlyout.insightsEntitiesUserLink).toContainText(PREVALENCE_USER_NAME);
        await expect(documentFlyout.insightsThreatIntelligencePanel).toBeVisible();
        await expect(documentFlyout.insightsCorrelationsPanel).toBeVisible();
        await expect(documentFlyout.insightsPrevalencePanel).toBeVisible();
      }
    );

    spaceTest('"Show full reason" opens the alert reason popover', async ({ pageObjects }) => {
      const { documentFlyout } = pageObjects;
      await documentFlyout.openForRule(ruleName);

      await documentFlyout.reasonPreviewButton.click();

      await expect(documentFlyout.reasonPopover).toBeVisible();
    });

    spaceTest(
      'the rule summary flyout shows the rule about, definition and schedule',
      async ({ pageObjects }) => {
        const { documentFlyout, ruleFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.ruleSummaryButton.click();
        await ruleFlyout.waitForRuleFlyout();

        await expect(ruleFlyout.aboutSectionContent).toContainText(RULE_DESCRIPTION);

        await ruleFlyout.definitionSectionHeader.click();
        await expect(ruleFlyout.definitionSectionContent).toContainText(sourceIndex);

        await ruleFlyout.scheduleSectionHeader.click();
        await expect(ruleFlyout.scheduleSectionContent).toBeVisible();
      }
    );

    spaceTest(
      'an expanded Insights section stays expanded when the flyout is reopened',
      async ({ page, pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);
        await documentFlyout.expandInsightsSection();

        await page.keyboard.press('Escape');
        await expect(documentFlyout.title).toBeHidden();
        await documentFlyout.openForRule(ruleName);

        await expect(documentFlyout.insightsSectionContent).toBeVisible();
      }
    );
  }
);
