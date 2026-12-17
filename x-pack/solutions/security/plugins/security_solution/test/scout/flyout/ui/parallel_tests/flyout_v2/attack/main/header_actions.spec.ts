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
  CURRENT_USER_PROFILE_API_PATH,
  ELASTIC_INTERNAL_ORIGIN_HEADER,
} from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import {
  cleanupAttackToolsSource,
  createAttackForRuleAlerts,
  createAttackToolsSource,
  deleteAttacksForAlerts,
  type AttackDocument,
} from '../../../../fixtures/attacks';

// Opening an attack loads the whole attacks page, then fetches the attack.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
const INVESTIGATE_ATTACK_IN_TIMELINE_TEST_SUBJ = 'attack-investigate-in-timeline-action-item';
const NOTE_SAVED_OBJECT_TYPE = 'siem-ui-timeline-note';
const NOTES_PAGE_OPEN_FLYOUT_TEST_SUBJ = 'securitySolutionNotesOpenFlyoutButton';

/**
 * Header and footer actions of the attack flyout, over an attack built from a real alert so that
 * updates which also touch the related alerts have an alert to update.
 */
spaceTest.describe(
  'Attack flyout v2 — header and footer actions',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let attack: AttackDocument & { alertIds: string[] };

    spaceTest.beforeEach(
      async ({ apiServices, browserAuth, esClient, kbnClient, page, scoutSpace }, testInfo) => {
        // Rule execution can be slow under parallel load.
        testInfo.setTimeout(testInfo.timeout + 120_000);

        const { sourceIndex } = await createAttackToolsSource(esClient, scoutSpace.id);
        const ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
        await apiServices.detectionRule.createCustomQueryRule({
          ...CUSTOM_QUERY_RULE,
          name: ruleName,
          index: [sourceIndex],
        });
        await apiServices.detectionAlerts.waitForAlerts(ruleName, 1, 120_000);
        attack = await createAttackForRuleAlerts({
          esClient,
          kbnClient,
          spaceId: scoutSpace.id,
          ruleName,
          title: `Scout attack header actions ${Date.now()}`,
        });

        await browserAuth.loginAsPlatformEngineer();
        await page.gotoApp(`security/attacks/redirect/${encodeURIComponent(attack.id)}`, {
          params: { index: attack.index, timestamp: attack.timestamp },
        });
      }
    );

    spaceTest.afterEach(async ({ apiServices, esClient, kbnClient, scoutSpace }) => {
      try {
        await apiServices.cases.cleanup.deleteAllCases(scoutSpace.id);
        await kbnClient.savedObjects.clean({
          types: [NOTE_SAVED_OBJECT_TYPE],
          space: scoutSpace.id,
        });
        await deleteAttacksForAlerts(esClient, scoutSpace.id, attack?.alertIds ?? []);
        await apiServices.detectionRule.deleteAll();
        await apiServices.detectionAlerts.deleteAll();
      } finally {
        await cleanupAttackToolsSource(esClient, scoutSpace.id);
      }
    });

    spaceTest(
      'status: acknowledging the attack and its alerts updates the header and the alerts',
      async ({ esClient, pageObjects, scoutSpace }) => {
        const { attackFlyout } = pageObjects;
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        await expect(attackFlyout.statusBadge).toContainText(/open/i);

        await attackFlyout.openStatusPopover();
        await attackFlyout.clickStatusAction('Mark as acknowledged');
        await attackFlyout.confirmUpdateAttacks({ withAlerts: true });

        await expect(attackFlyout.statusBadge).toContainText(/acknowledged/i);
        await expect
          .poll(async () => {
            const { hits } = await esClient.search<Record<string, unknown>>({
              index: `.alerts-security.alerts-${scoutSpace.id}`,
              query: { ids: { values: attack.alertIds } },
              fields: ['kibana.alert.workflow_status'],
              _source: false,
            });
            return hits.hits.map((hit) => hit.fields?.['kibana.alert.workflow_status']?.[0]);
          })
          .toStrictEqual(['acknowledged']);
      }
    );

    // FIXME: in the attack flyout's "Assign attack" panel, neither a pointer click nor the keyboard
    // (filter, ArrowDown, Enter) ticks a user: the option stays unchecked, "0 assignees selected",
    // and focus jumps to the panel's Back button. A click event dispatched straight to the option
    // does tick it, so something in the header popover swallows real input. The same panel works in
    // the document flyout. Un-fixme once the attack assignees popover accepts the selection.
    spaceTest.fixme(
      'assignees: assigning the current user shows the avatar in the header',
      async ({ kbnUrl, page, pageObjects }) => {
        const { attackFlyout } = pageObjects;
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        const meResponse = await page.request.get(kbnUrl.get(CURRENT_USER_PROFILE_API_PATH), {
          headers: ELASTIC_INTERNAL_ORIGIN_HEADER,
        });
        const { username } = await meResponse.json();

        await attackFlyout.openAssigneesPanel();
        await attackFlyout.assignUser(username);
        await attackFlyout.confirmUpdateAttacks({ withAlerts: false });

        await expect(attackFlyout.getAssigneeAvatar(username)).toBeVisible();
      }
    );

    spaceTest('take action: investigate in timeline opens Timeline', async ({ pageObjects }) => {
      const { attackFlyout, timelinePage } = pageObjects;
      await expect(attackFlyout.title).toHaveText(attack.title, {
        timeout: FLYOUT_OPEN_TIMEOUT_MS,
      });

      await attackFlyout.clickTakeActionItem(INVESTIGATE_ATTACK_IN_TIMELINE_TEST_SUBJ);

      await expect(timelinePage.panel).toBeVisible();
    });

    spaceTest(
      'notes: a note added from the header is listed, and the notes page opens the attack from it',
      async ({ page, pageObjects }) => {
        // The notes header block and the notes tool are shared with the document flyout.
        const { attackFlyout, documentFlyout } = pageObjects;
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
        const note = `Scout attack note ${Date.now()}`;

        await documentFlyout.addNote(note);

        await expect(documentFlyout.notesComments).toHaveCount(1);
        await expect(documentFlyout.notesComments).toContainText(note);
        await expect(documentFlyout.notesCount).toHaveText('1');

        // The notes page only knows the note's document id; its "open flyout" button looks the id up
        // and opens the attack flyout rather than the document flyout.
        await page.gotoApp('security/administration/notes');
        await page.testSubj.locator(NOTES_PAGE_OPEN_FLYOUT_TEST_SUBJ).click();
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });
      }
    );

    spaceTest(
      'take action: add to case attaches the attack to an existing case',
      async ({ apiServices, pageObjects, scoutSpace }) => {
        const { attackFlyout } = pageObjects;
        const caseTitle = `Scout attack case ${Date.now()}`;
        const { data: existingCase } = await apiServices.cases.create(
          {
            title: caseTitle,
            description: 'Created by the Scout attack flyout specs.',
            tags: [],
            connector: { id: 'none', name: 'none', type: '.none', fields: null },
            settings: { syncAlerts: false },
            owner: 'securitySolution',
          },
          scoutSpace.id
        );
        await expect(attackFlyout.title).toHaveText(attack.title, {
          timeout: FLYOUT_OPEN_TIMEOUT_MS,
        });

        await attackFlyout.addToExistingCase(existingCase.id);

        await expect(attackFlyout.caseAttachedToast).toContainText(caseTitle);
      }
    );
  }
);
