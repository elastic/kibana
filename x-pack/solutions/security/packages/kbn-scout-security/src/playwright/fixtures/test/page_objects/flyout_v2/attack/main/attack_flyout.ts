/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

const CORRELATIONS_TABLE_TEST_ID = 'attack-flyout-v2-correlations-tool-table';

/**
 * Page object for the flyout_v2 attack flyout (an attack discovery document) and the tools it
 * opens. The flyout opens from the attacks table, a case attachment, the attack redirect URL or a
 * `flyoutV2` / legacy `flyout` URL param.
 */
export class AttackFlyout {
  /** Attack title text. FlyoutTitle suffixes the header title test subject with "Text". */
  public readonly title: Locator;

  // --- Header ---
  /** Workflow status badge in the header; a button that opens the status popover. */
  public readonly statusBadge: Locator;
  /** Popover listing the status changes. EUI portals it, so it is found by its dialog name. */
  public readonly statusPopover: Locator;
  /** "+" button that opens the assignees popover. */
  public readonly assigneesAddButton: Locator;
  /** Panel of the shared user-profiles selectable, reached from the assignees popover. */
  public readonly assigneesApplyPanel: Locator;
  public readonly assigneesApplyButton: Locator;
  /** Modal asking whether to update the attack only or the attack and its alerts. */
  public readonly updateAttacksModal: Locator;
  /**
   * The status badge as a button. The badge only becomes one when the user can change the status,
   * so read-only users see the badge but not this button.
   */
  public readonly statusChangeButton: Locator;
  /** Placeholder the assignees block shows when the user cannot assign the attack. */
  public readonly assigneesEmpty: Locator;

  // --- Footer ---
  public readonly takeActionButton: Locator;
  /** Take action popover. EUI portals it, so it is found by its dialog name. */
  public readonly takeActionMenu: Locator;

  // --- Add to case ---
  public readonly allCasesModal: Locator;
  public readonly caseAttachedToast: Locator;

  // --- Overview tab, Insights section ---
  public readonly insightsSectionHeader: Locator;
  public readonly insightsSectionContent: Locator;
  /** Title link of the Insights "Correlation" panel; opens the correlations tool. */
  public readonly correlationsLink: Locator;
  /** Title link of the Insights "Entities" panel; opens the entities tool. */
  public readonly entitiesLink: Locator;

  // --- Correlations tool ---
  /** Body of the correlations tool (alerts related to the attack). */
  public readonly correlationsTool: Locator;
  /** Table of the attack's related alerts. */
  public readonly correlationsTable: Locator;
  /** Preview (expand) buttons of the related alert rows; each opens the alert as a child flyout. */
  public readonly correlationsAlertPreviewButtons: Locator;
  /**
   * EUI Back button of the correlations tool. Scoped to the flyout holding the tool: flyouts
   * backgrounded in the same history group keep their own (off-screen) Back button.
   */
  public readonly correlationsToolBackButton: Locator;

  // --- Entities tool ---
  /** Body of the entities tool (hosts and users of the related alerts). */
  public readonly entitiesTool: Locator;
  /** Host section of the entities tool; its title link opens the host entity flyout. */
  public readonly entitiesToolHostDetails: Locator;
  public readonly entitiesToolHostLink: Locator;
  /** User section of the entities tool; its title link opens the user entity flyout. */
  public readonly entitiesToolUserDetails: Locator;
  public readonly entitiesToolUserLink: Locator;

  private readonly page: ScoutPage;

  constructor(page: ScoutPage) {
    this.page = page;
    this.title = page.testSubj.locator('attack-flyout-v2-header-titleText');

    // The header blocks put their test subject on the block title, so scope the shared status
    // badge to the flyout holding the attack title instead.
    this.statusBadge = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title })
      .locator(page.testSubj.locator('rule-status-badge'));
    this.statusPopover = page.getByRole('dialog', { name: 'Change attack status' });
    this.assigneesAddButton = page.testSubj.locator('attack-flyout-v2-header-assignees-add-button');
    this.assigneesApplyPanel = page.testSubj.locator('securitySolutionAssigneesApplyPanel');
    this.assigneesApplyButton = page.testSubj.locator('securitySolutionAssigneesApplyButton');
    this.updateAttacksModal = page.testSubj.locator('update-attacks-modal');
    this.statusChangeButton = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title })
      .getByRole('button', { name: 'Click to change alert status' });
    this.assigneesEmpty = page.testSubj.locator('attack-flyout-v2-header-assignees-empty');
    this.takeActionButton = page.testSubj.locator('attack-flyout-v2-footer-take-action-button');
    this.takeActionMenu = page.getByRole('dialog', { name: 'Take action' });
    this.allCasesModal = page.testSubj.locator('all-cases-modal');
    this.caseAttachedToast = page.testSubj.locator('cases-toast-success-attach');

    this.insightsSectionHeader = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-sectionHeader'
    );
    this.insightsSectionContent = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-sectionContent'
    );
    this.correlationsLink = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-correlationsTitleLink'
    );
    this.entitiesLink = page.testSubj.locator(
      'attack-flyout-v2-overview-insights-entitiesTitleLink'
    );

    this.correlationsTool = page.testSubj.locator('attack-flyout-v2-correlations-tool');
    this.correlationsTable = page.testSubj.locator(`${CORRELATIONS_TABLE_TEST_ID}Table`);
    this.correlationsAlertPreviewButtons = page.testSubj.locator(
      `${CORRELATIONS_TABLE_TEST_ID}AlertPreviewButton`
    );
    this.correlationsToolBackButton = page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.correlationsTool })
      .locator(page.testSubj.locator('euiFlyoutMenuBackButton'));

    this.entitiesTool = page.testSubj.locator('attack-flyout-v2-entities-tool');
    this.entitiesToolHostDetails = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutHostsDetailsPanel"]'
    );
    this.entitiesToolHostLink = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutHostsDetailsTitleLink"]'
    );
    this.entitiesToolUserDetails = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutUsersDetailsPanel"]'
    );
    this.entitiesToolUserLink = this.entitiesTool.locator(
      '[data-test-subj="securitySolutionFlyoutUsersDetailsTitleLink"]'
    );
  }

  /**
   * Expand the Insights section and wait for its content. Specs run in fresh browser contexts
   * where the section is collapsed by default, so this always clicks the header.
   */
  async expandInsightsSection() {
    await this.insightsSectionHeader.click();
    await this.insightsSectionContent.waitFor({ state: 'visible' });
  }

  /** Open the header status popover. */
  async openStatusPopover() {
    await this.statusBadge.click();
    await this.statusPopover.waitFor({ state: 'visible' });
  }

  /** Click a status change in the open status popover, by its label (e.g. "Mark as acknowledged"). */
  async clickStatusAction(label: string) {
    await this.statusPopover.getByRole('menuitem', { name: label }).click();
  }

  /**
   * Answer the update-attacks modal that follows a status or assignee change.
   * @param withAlerts true to also update the attack's related alerts.
   */
  async confirmUpdateAttacks({ withAlerts }: { withAlerts: boolean }) {
    await this.updateAttacksModal
      .locator(
        `[data-test-subj="update-attacks-modal-${
          withAlerts ? 'update-attacks-and-alerts' : 'update-attacks-only'
        }"]`
      )
      .click();
    await this.updateAttacksModal.waitFor({ state: 'hidden' });
  }

  /** Open the assignees popover and its "Assign" panel, holding the user-profiles selectable. */
  async openAssigneesPanel() {
    await this.assigneesAddButton.click();
    await this.page.testSubj.locator('attack-assignees-context-menu-item').click();
    await this.assigneesApplyPanel.waitFor({ state: 'visible' });
  }

  /** Select the given user in the assignees panel and apply. */
  async assignUser(username: string) {
    const option = this.page.testSubj.locator(`userProfileSelectableOption-${username}`);
    const checkedOption = option.and(this.page.locator('[aria-checked="true"]'));
    await option.waitFor({ state: 'visible' });
    await option.click();
    await checkedOption.waitFor({ state: 'visible' });
    await this.assigneesApplyButton.click();
  }

  /** Return the avatar of the given user in the header. */
  getAssigneeAvatar(username: string): Locator {
    return this.page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title })
      .locator(`[data-test-subj="securitySolutionUsersAvatar-${username}"]`);
  }

  /** Open the footer Take action menu and click the item with the given test subject. */
  async clickTakeActionItem(testSubj: string) {
    await this.takeActionButton.click();
    await this.page.testSubj.locator(testSubj).click();
  }

  /** Open the footer Take action menu. */
  async openTakeActionMenu() {
    await this.takeActionButton.click();
    await this.takeActionMenu.waitFor({ state: 'visible' });
  }

  /** Return the item with the given test subject in the open Take action menu. */
  takeActionItem(testSubj: string): Locator {
    return this.takeActionMenu.locator(`[data-test-subj="${testSubj}"]`);
  }

  /** Take action > Add to case, then pick an existing case by id in the select-case modal. */
  async addToExistingCase(caseId: string) {
    await this.clickTakeActionItem('attack-add-to-case');
    await this.allCasesModal.locator(`[data-test-subj="cases-table-row-select-${caseId}"]`).click();
  }
}
