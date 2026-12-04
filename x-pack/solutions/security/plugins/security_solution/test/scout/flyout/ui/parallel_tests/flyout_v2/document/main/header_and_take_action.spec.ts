/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

const RISK_SCORE = 73;
const ACKNOWLEDGE_MENU_ITEM_TEST_SUBJ = 'acknowledged-alert-status';
const ISOLATE_HOST_MENU_ITEM_TEST_SUBJ = 'isolate-host-action-item';
const RESPOND_MENU_ITEM_TEST_SUBJ = 'endpointResponseActions-action-item';
const NOTE_SAVED_OBJECT_TYPE = 'siem-ui-timeline-note';

/**
 * The document flyout header (risk score, severity, notes) and its Take action menu (status, cases,
 * response actions), over an alert from the prevalence fixture (a plain, non-endpoint event).
 */
spaceTest.describe(
  'Document flyout v2 — header and Take action',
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
        risk_score: RISK_SCORE,
        severity: 'high',
      });
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, kbnClient, scoutSpace }) => {
      try {
        await apiServices.cases.cleanup.deleteAllCases(scoutSpace.id);
        await kbnClient.savedObjects.clean({
          types: [NOTE_SAVED_OBJECT_TYPE],
          space: scoutSpace.id,
        });
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await apiServices.prevalence.cleanupPrevalenceFixture(scoutSpace.id);
      }
    });

    spaceTest('header shows the rule risk score and severity', async ({ pageObjects }) => {
      const { documentFlyout } = pageObjects;
      await documentFlyout.openForRule(ruleName);

      await expect(documentFlyout.riskScoreValue).toHaveText(String(RISK_SCORE));
      await expect(documentFlyout.severity).toHaveText('High');
    });

    spaceTest(
      'adding a note from the header updates the count and lists it in the notes tool',
      async ({ pageObjects }) => {
        const { documentFlyout } = pageObjects;
        const note = `Scout note ${Date.now()}`;
        await documentFlyout.openForRule(ruleName);

        await documentFlyout.addNote(note);

        await expect(documentFlyout.notesComments).toHaveCount(1);
        await expect(documentFlyout.notesComments).toContainText(note);
        await expect(documentFlyout.notesCount).toHaveText('1');
      }
    );

    spaceTest(
      'Take action > Mark as acknowledged updates the badge and shows the last status change',
      async ({ pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        await documentFlyout.openTakeActionMenu();
        await documentFlyout.clickTakeActionItem(ACKNOWLEDGE_MENU_ITEM_TEST_SUBJ);

        await expect(documentFlyout.statusBadge).toContainText(/acknowledged/i);
        await expect(documentFlyout.workflowStatusDetails).toContainText('Alert status updated by');
      }
    );

    spaceTest('Take action > Add to case can create a new case', async ({ pageObjects }) => {
      const { documentFlyout } = pageObjects;
      const caseTitle = `Scout new case ${Date.now()}`;
      await documentFlyout.openForRule(ruleName);

      await documentFlyout.addToNewCase(caseTitle);

      await expect(documentFlyout.caseAttachedToast).toContainText(caseTitle);
    });

    spaceTest(
      'Take action > Add to case can attach the alert to an existing case',
      async ({ apiServices, pageObjects, scoutSpace }) => {
        const { documentFlyout } = pageObjects;
        const caseTitle = `Scout existing case ${Date.now()}`;
        const { data: existingCase } = await apiServices.cases.create(
          {
            title: caseTitle,
            description: 'Created by the Scout document flyout specs.',
            tags: [],
            connector: { id: 'none', name: 'none', type: '.none', fields: null },
            settings: { syncAlerts: false },
            owner: 'securitySolution',
          },
          scoutSpace.id
        );
        await documentFlyout.openForRule(ruleName);

        await documentFlyout.addToExistingCase(existingCase.id);

        await expect(documentFlyout.caseAttachedToast).toContainText(caseTitle);
      }
    );

    spaceTest(
      'Take action on a non-endpoint alert: Isolate host and Respond are not available',
      async ({ pageObjects }) => {
        const { documentFlyout } = pageObjects;
        await documentFlyout.openForRule(ruleName);

        await documentFlyout.openTakeActionMenu();

        // Both are disabled without Elastic Defend, and hidden for roles without the response
        // privileges; either way, neither can be used.
        await expect(documentFlyout.takeActionMenu).toBeVisible();
        for (const testSubj of [ISOLATE_HOST_MENU_ITEM_TEST_SUBJ, RESPOND_MENU_ITEM_TEST_SUBJ]) {
          await expect(documentFlyout.enabledTakeActionItem(testSubj)).toHaveCount(0);
        }
      }
    );
  }
);
