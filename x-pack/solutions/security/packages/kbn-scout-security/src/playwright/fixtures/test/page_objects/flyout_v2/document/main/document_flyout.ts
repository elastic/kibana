/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';
import { AlertsTablePage } from '../../../alerts_table';

/**
 * Page object for the flyout_v2 document flyout (alert / event) opened via
 * `services.overlays.openSystemFlyout` from the alerts table or Timeline.
 */
export class DocumentFlyout {
  /** Header title text for alerts and events. */
  public readonly title: Locator;
  /** Header "Share alert" button, which copies the alert details redirect link. */
  public readonly shareButton: Locator;
  /** Header pager, shown when the flyout was opened from a table with more than one document. */
  public readonly pagination: Locator;
  /** Workflow status badge (open / acknowledged / closed). */
  public readonly statusBadge: Locator;
  /** Assignees content. */
  public readonly assignees: Locator;
  /** "+" button to add assignees. */
  public readonly assigneesAddButton: Locator;
  /** Investigation section header in the overview tab. */
  public readonly investigationSection: Locator;
  /** "Highlighted fields" table inside the Investigation section. */
  public readonly highlightedFieldsTable: Locator;
  /** Visualizations section header in the overview tab. */
  public readonly visualizationsSection: Locator;
  /** Insights section header in the overview tab. */
  public readonly insightsSection: Locator;
  /** Insights section content, only visible while the section is expanded. */
  public readonly insightsSectionContent: Locator;
  /** Take action footer button. */
  public readonly takeActionButton: Locator;
  /** Take action context menu panel. */
  public readonly takeActionMenu: Locator;
  /** Container for a child document flyout */
  public readonly childDocumentFlyout: Locator;
  /** Alert title text scoped inside the child document flyout. */
  public readonly childDocumentAlertTitle: Locator;
  /** Status-change context menu rendered inside the header badge popover. */
  public readonly statusPopoverMenu: Locator;
  /** EuiSelectable inside the "closing reason" sub-panel. */
  public readonly closingReasonSelectable: Locator;
  /** "Close alert" submit button inside the "closing reason" sub-panel. */
  public readonly closingReasonSubmitButton: Locator;

  /** Main panel wrapper for the assignees popover content. */
  public readonly assigneesApplyPanel: Locator;
  /** "Apply" button inside the assignees popover. */
  public readonly assigneesApplyButton: Locator;

  // --- Header summary ---
  /** Severity badge. Its test subject is generic, so it is scoped to the flyout. */
  public readonly severity: Locator;
  public readonly riskScoreValue: Locator;
  /** "Add note" button, shown while the alert has no notes. */
  public readonly notesAddButton: Locator;
  /** Note count, shown once the alert has notes. */
  public readonly notesCount: Locator;

  // --- Notes tool ---
  public readonly notesTool: Locator;
  public readonly notesTextarea: Locator;
  public readonly notesSubmitButton: Locator;
  public readonly notesComments: Locator;

  // --- Overview: About ---
  public readonly ruleDescription: Locator;
  public readonly ruleSummaryButton: Locator;
  public readonly mitreAttackDetails: Locator;
  /** "Alert status updated by …", shown once the workflow status has been changed. */
  public readonly workflowStatusDetails: Locator;

  /** "Show full reason" button, and the popover it opens. */
  public readonly reasonPreviewButton: Locator;
  public readonly reasonPopover: Locator;

  // --- Overview: Investigation ---
  public readonly investigationGuideButton: Locator;
  /** Investigation guide tool body, where the rule's markdown note renders. */
  public readonly investigationGuideView: Locator;
  /** Investigation guide block of the Investigation section (button, or the no-guide callout). */
  public readonly investigationGuideSection: Locator;

  // --- Overview: Insights ---
  public readonly insightsEntitiesHostLink: Locator;
  public readonly insightsEntitiesUserLink: Locator;
  public readonly insightsCorrelationsPanel: Locator;
  public readonly insightsPrevalencePanel: Locator;
  public readonly insightsThreatIntelligencePanel: Locator;

  // --- Tabs ---
  public readonly overviewTab: Locator;
  public readonly tableTab: Locator;
  public readonly jsonTab: Locator;
  public readonly documentTable: Locator;
  public readonly documentTableSearchInput: Locator;
  public readonly jsonView: Locator;
  public readonly jsonCopyButton: Locator;
  /** The whole child document flyout (the child test subject is on its header only). */
  public readonly childDocumentFlyoutRoot: Locator;

  // --- Header settings (overlay vs push) ---
  public readonly settingsButton: Locator;
  public readonly settingsPushOption: Locator;
  public readonly settingsOverlayOption: Locator;

  /** Callout shown when the flyout's document id matches no document. */
  public readonly notFoundCallout: Locator;

  // --- Add to case ---
  public readonly allCasesModal: Locator;
  public readonly createCaseFlyout: Locator;
  public readonly caseAttachedToast: Locator;

  private readonly page: ScoutPage;

  constructor(page: ScoutPage) {
    this.page = page;
    this.title = page.testSubj.locator('securitySolutionFlyoutAlertTitleText');
    this.shareButton = page.testSubj.locator('securitySolutionFlyoutHeaderShareButton');
    this.statusBadge = page.testSubj.locator('rule-status-badge');
    this.assignees = page.testSubj.locator('securitySolutionFlyoutHeaderAssignees');
    this.assigneesAddButton = page.testSubj.locator(
      'securitySolutionFlyoutHeaderAssigneesAddButton'
    );
    this.investigationSection = page.testSubj.locator(
      'securitySolutionFlyoutInvestigationSectionHeader'
    );
    this.highlightedFieldsTable = page.testSubj.locator(
      'securitySolutionFlyoutHighlightedFieldsDetails'
    );
    this.visualizationsSection = page.testSubj.locator(
      'securitySolutionFlyoutVisualizationsHeader'
    );
    this.insightsSection = page.testSubj.locator('securitySolutionFlyoutInsightsSectionHeader');
    this.insightsSectionContent = page.testSubj.locator(
      'securitySolutionFlyoutInsightsSectionContent'
    );
    this.takeActionButton = page.testSubj.locator('securitySolutionFlyoutFooterDropdownButton');
    this.takeActionMenu = page.testSubj.locator('takeActionPanelMenu');
    this.childDocumentFlyout = page.testSubj.locator('securitySolutionFlyoutChildDocumentFlyout');
    this.childDocumentAlertTitle = this.childDocumentFlyout.getByTestId(
      'securitySolutionFlyoutAlertTitleText'
    );
    this.statusPopoverMenu = page.testSubj.locator('event-details-alertStatusPopover');
    this.closingReasonSelectable = page.testSubj.locator('alert-closing-reason-selectable');
    this.closingReasonSubmitButton = page.testSubj.locator('alert-closing-reason-submit-button');
    this.assigneesApplyPanel = page.testSubj.locator('securitySolutionAssigneesApplyPanel');
    this.assigneesApplyButton = page.testSubj.locator('securitySolutionAssigneesApplyButton');

    const flyoutRoot = page.locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title });
    this.severity = flyoutRoot.locator(page.testSubj.locator('severity'));
    this.pagination = page.testSubj.locator('securitySolutionFlyoutV2DocumentPagination');
    this.riskScoreValue = page.testSubj.locator('securitySolutionFlyoutHeaderRiskScoreValue');
    this.notesAddButton = page.testSubj.locator('securitySolutionFlyoutHeaderNotesAddNoteButton');
    this.notesCount = page.testSubj.locator('securitySolutionFlyoutHeaderNotesCount');

    this.notesTool = page.testSubj.locator('securitySolutionFlyoutNotesTabContent');
    this.notesTextarea = this.notesTool.locator(
      '[data-test-subj="securitySolutionNotesAddNotesMarkdown"] textarea'
    );
    this.notesSubmitButton = this.notesTool.locator(
      '[data-test-subj="securitySolutionNotesAddNotesButton"]'
    );
    this.notesComments = this.notesTool.locator(
      '[data-test-subj^="securitySolutionNotesNotesComment-"]'
    );

    this.ruleDescription = page.testSubj.locator('securitySolutionFlyoutAlertDescriptionDetails');
    this.ruleSummaryButton = page.testSubj.locator('securitySolutionFlyoutRuleSummaryButton');
    this.mitreAttackDetails = page.testSubj.locator('securitySolutionFlyoutMitreAttackDetails');
    this.workflowStatusDetails = page.testSubj.locator(
      'securitySolutionFlyoutWorkflowStatusDetails'
    );

    this.investigationGuideButton = page.testSubj.locator(
      'securitySolutionFlyoutInvestigationGuideButton'
    );
    this.investigationGuideView = page.testSubj.locator('investigation-guide-full-view');
    this.investigationGuideSection = page.testSubj.locator(
      'securitySolutionFlyoutInvestigationGuide'
    );
    this.reasonPreviewButton = page.testSubj.locator('securitySolutionFlyoutReasonPreviewButton');
    this.reasonPopover = page.testSubj.locator('securitySolutionFlyoutReasonPopover');

    this.insightsEntitiesHostLink = page.testSubj.locator(
      'securitySolutionFlyoutInsightsEntitiesHostOverviewLink'
    );
    this.insightsEntitiesUserLink = page.testSubj.locator(
      'securitySolutionFlyoutInsightsEntitiesUserOverviewLink'
    );
    this.insightsCorrelationsPanel = page.testSubj.locator(
      'securitySolutionFlyoutCorrelationsPanel'
    );
    this.insightsPrevalencePanel = page.testSubj.locator(
      'securitySolutionFlyoutInsightsPrevalencePanel'
    );
    this.insightsThreatIntelligencePanel = page.testSubj.locator(
      'securitySolutionFlyoutInsightsThreatIntelligencePanel'
    );

    this.overviewTab = flyoutRoot.locator(
      page.testSubj.locator('securitySolutionDocumentDetailsFlyoutOverviewTab')
    );
    this.tableTab = flyoutRoot.locator(
      page.testSubj.locator('securitySolutionDocumentDetailsFlyoutTableTab')
    );
    this.jsonTab = flyoutRoot.locator(
      page.testSubj.locator('securitySolutionDocumentDetailsFlyoutJsonTab')
    );
    this.documentTable = flyoutRoot.locator(
      page.testSubj.locator('securitySolutionFlyoutDocumentTable')
    );
    this.documentTableSearchInput = flyoutRoot.locator(
      page.testSubj.locator('securitySolutionFlyoutDocumentTableSearchInput')
    );
    this.jsonView = flyoutRoot.locator(page.testSubj.locator('securitySolutionFlyoutjsonView'));
    this.jsonCopyButton = flyoutRoot.locator(
      page.testSubj.locator('securitySolutionFlyoutJsonTabCopyToClipboard')
    );
    this.settingsButton = page.testSubj.locator('securitySolutionFlyoutHeaderSettingsButton');
    this.settingsPushOption = page.testSubj.locator(
      'securitySolutionFlyoutHeaderFlyoutTypePushOption'
    );
    this.settingsOverlayOption = page.testSubj.locator(
      'securitySolutionFlyoutHeaderFlyoutTypeOverlayOption'
    );
    this.notFoundCallout = page.testSubj.locator('document-overview-wrapper-not-found');
    this.childDocumentFlyoutRoot = page.locator(euiSelectors.flyout.ROOT_SELECTOR, {
      has: this.childDocumentFlyout,
    });

    this.allCasesModal = page.testSubj.locator('all-cases-modal');
    this.createCaseFlyout = page.testSubj.locator('create-case-flyout');
    this.caseAttachedToast = page.testSubj.locator('cases-toast-success-attach');
  }

  /** Add a note from the header "Add note" button, through the notes tool it opens. */
  async addNote(text: string) {
    await this.notesAddButton.click();
    await this.notesTextarea.fill(text);
    await this.notesSubmitButton.click();
  }

  /** Take action > Add to case, then create a new case from the select-case modal. */
  async addToNewCase(title: string) {
    await this.openTakeActionMenu();
    await this.clickTakeActionItem('add-to-case-action');
    await this.allCasesModal.locator('[data-test-subj="cases-table-add-case-filter-bar"]').click();
    await this.createCaseFlyout.locator('[data-test-subj="caseTitle"] input').fill(title);
    await this.createCaseFlyout
      .locator('[data-test-subj="caseDescription"] textarea')
      .fill(`Created by the Scout document flyout specs.`);
    await this.createCaseFlyout.locator('[data-test-subj="create-case-submit"]').click();
  }

  /** Take action > Add to case, then pick an existing case by id in the select-case modal. */
  async addToExistingCase(caseId: string) {
    await this.openTakeActionMenu();
    await this.clickTakeActionItem('add-to-case-action');
    await this.allCasesModal.locator(`[data-test-subj="cases-table-row-select-${caseId}"]`).click();
  }

  /** Return the Take action menu item with the given test subject. */
  takeActionItem(testSubj: string): Locator {
    return this.takeActionMenu.locator(`[data-test-subj="${testSubj}"]`);
  }

  /** Return the Take action menu item with the given test subject, only if it is enabled. */
  enabledTakeActionItem(testSubj: string): Locator {
    return this.takeActionItem(testSubj).and(this.page.locator(':enabled'));
  }

  /** Wait for the flyout to be visible and fully loaded. */
  async waitForAlertFlyout() {
    await this.title.waitFor({ state: 'visible', timeout: 15_000 });
  }

  /**
   * Open the document flyout for an alert produced by `ruleName`: navigate to the alerts table,
   * wait for the rule's first alert to appear, expand its row, and wait for the flyout to load. The
   * flyout is always reached from the alerts table in these suites, so this composes
   * AlertsTablePage to give specs a single entry point instead of repeating the preamble.
   *
   * The rules these specs create query shared index patterns (e.g. `auditbeat-*`) that other Scout
   * configs on the same server may also have loaded documents into, so a rule can legitimately
   * emit more than one alert. Callers only need one alert of their rule, so open the first.
   */
  async openForRule(ruleName: string) {
    const alertsTable = new AlertsTablePage(this.page);
    await alertsTable.navigate();
    await alertsTable.expandFirstAlertDetailsFlyout(ruleName);
    await this.waitForAlertFlyout();
  }

  /**
   * Expand the Insights section and wait for its content to become visible. Specs run in fresh
   * browser contexts where the section is collapsed by default, so this always clicks the header.
   */
  async expandInsightsSection() {
    await this.insightsSection.click();
    await this.insightsSectionContent.waitFor({ state: 'visible' });
  }

  /** Wait for the child document flyout (opened from a tools overlay) to be visible. */
  async waitForChildDocumentFlyout() {
    await this.childDocumentFlyout.waitFor({ state: 'visible', timeout: 15_000 });
  }

  /** Close the child document flyout and wait for it to be removed. */
  async closeChildDocumentFlyout() {
    await this.page.keyboard.press('Escape');
    await this.childDocumentFlyout.waitFor({ state: 'hidden' });
  }

  /** Open the Take action popover and wait for the context menu to appear. */
  async openTakeActionMenu() {
    await this.takeActionButton.click();
    await this.takeActionMenu.waitFor({ state: 'visible' });
  }

  /** Click a menu item inside the Take action context menu by its test-subject. */
  async clickTakeActionItem(testSubj: string) {
    await this.takeActionMenu.locator(`[data-test-subj="${testSubj}"]`).click();
  }

  /** The flyout link of a field's value in the Table tab (IP addresses, host and user names, …). */
  documentTableFieldLink(field: string): Locator {
    return this.documentTable
      .locator(`[data-test-subj="flyout-table-row-${field}"]`)
      .locator('[data-test-subj="securitySolutionFlyoutOpenFlyoutLink"]');
  }

  /**
   * Returns the child-flyout link rendered for a supported highlighted field, scoped to that
   * field's row in the Highlighted fields table. Supported fields include IP addresses, host and
   * user names, and the rule name.
   */
  highlightedFieldChildLink(field: string): Locator {
    return (
      this.highlightedFieldsTable
        .locator('tr')
        .filter({ hasText: field })
        // The shared OpenFlyoutLink component renders the linkable value as an EuiLink with this test
        // subject (OPEN_FLYOUT_LINK_TEST_ID = `${PREFIX}OpenFlyoutLink`); the old
        // `securitySolutionFlyoutChildLink` id no longer exists (renamed in PR #274017).
        .locator('[data-test-subj="securitySolutionFlyoutOpenFlyoutLink"]')
    );
  }

  /** Click the header status badge and wait for the status-change popover to appear. */
  async openStatusPopover() {
    await this.statusBadge.click();
    await this.statusPopoverMenu.waitFor({ state: 'visible' });
  }

  /** Click a status action item inside the header badge popover by its test-subject. */
  async clickStatusPopoverAction(testSubj: string) {
    await this.statusPopoverMenu.locator(`[data-test-subj="${testSubj}"]`).click();
  }

  /** Select a closing reason option by its visible label in the EuiSelectable. */
  async selectClosingReason(label: string) {
    await this.closingReasonSelectable.waitFor({ state: 'visible' });
    await this.closingReasonSelectable.getByRole('option', { name: label }).click();
  }

  /** Click the "Close alert" submit button in the closing reason sub-panel. */
  async submitClosingReason() {
    await this.closingReasonSubmitButton.click();
  }

  /** Click the "+" assignees button and wait for the assignees panel to appear. */
  async openAssigneesPanel() {
    await this.assigneesAddButton.click();
    await this.assigneesApplyPanel.waitFor({ state: 'visible' });
  }

  /** Click the user option for the given username in the assignees selectable. */
  async selectAssignee(username: string) {
    const option = this.page.testSubj.locator(`userProfileSelectableOption-${username}`);
    await option.waitFor({ state: 'visible' });
    await option.click();
    await option.and(this.page.locator('[aria-checked="true"]')).waitFor({ state: 'visible' });
  }

  /** Click the "Apply" button in the assignees panel. */
  async applyAssignees() {
    await this.assigneesApplyButton.click();
  }

  /** Return the avatar locator for the given username, scoped to the flyout header assignees area. */
  getAssigneeAvatar(username: string): Locator {
    return this.assignees.locator(`[data-test-subj="securitySolutionUsersAvatar-${username}"]`);
  }

  /** A button of the header pager (EuiPagination's first / previous / next / last buttons). */
  paginationButton(button: 'first' | 'previous' | 'next' | 'last'): Locator {
    return this.pagination.getByTestId(`pagination-button-${button}`);
  }
}
