/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { expect } from '../../../../../ui';

const TIMELINES_URL = 'security/timelines';
const TIMELINE_TEMPLATES_URL = 'security/timelines/template';

export class TimelinePage {
  readonly panel: Locator;
  readonly queryInput: Locator;
  readonly saveStatus: Locator;
  readonly saveButton: Locator;
  readonly saveTooltip: Locator;
  readonly closeButton: Locator;
  readonly saveModal: Locator;
  readonly titleInput: Locator;
  readonly descriptionInput: Locator;
  readonly saveModalSaveButton: Locator;
  readonly saveAsNewSwitch: Locator;
  readonly newTimelineDropdownButton: Locator;
  readonly createNewTimelineOption: Locator;
  readonly bottomBarToggle: Locator;
  readonly timelinesTable: Locator;
  readonly createFromTemplateButton: Locator;
  readonly customTemplatesTab: Locator;
  readonly kqlTextarea: Locator;
  readonly searchContainer: Locator;
  readonly saveButtonTooltipAnchor: Locator;
  readonly timelineRows: Locator;
  readonly batchActionsButton: Locator;
  readonly superTimelineBadge: Locator;
  readonly viewSuperTimelineAction: Locator;
  readonly addToFavoritesButton: Locator;
  /** Data providers area of the query tab (e.g. filled by an "Investigate in Timeline" action). */
  readonly dataProviders: Locator;
  /** Expand button of the Timeline row; unique when the query matches a single event. */
  readonly rowExpandButton: Locator;

  constructor(private readonly page: ScoutPage) {
    this.panel = this.page.testSubj.locator('timeline-modal-header-panel');
    this.queryInput = this.page.testSubj.locator('timelineQueryInput');
    this.saveStatus = this.panel.locator('[data-test-subj="timeline-save-status"]');
    this.saveButton = this.page.testSubj.locator('timeline-modal-save-timeline');
    this.saveTooltip = this.page.testSubj.locator('timeline-modal-save-timeline-tooltip');
    this.closeButton = this.page.testSubj.locator('timeline-modal-header-close-button');
    this.saveModal = this.page.testSubj.locator('save-timeline-modal');
    this.titleInput = this.page.testSubj.locator('save-timeline-modal-title-input');
    this.descriptionInput = this.page.testSubj.locator('save-timeline-modal-description-input');
    this.saveModalSaveButton = this.page.testSubj.locator('save-timeline-modal-save-button');
    this.saveAsNewSwitch = this.page.testSubj.locator('save-timeline-modal-save-as-new-switch');
    this.newTimelineDropdownButton = this.page.testSubj.locator(
      'timeline-modal-new-timeline-dropdown-button'
    );
    this.createNewTimelineOption = this.page.testSubj.locator('timeline-modal-new-timeline');
    this.bottomBarToggle = this.page.testSubj.locator('timeline-bottom-bar-title-button');
    this.timelinesTable = this.page.testSubj.locator('timelines-table');
    this.createFromTemplateButton = this.page.testSubj.locator('create-from-template');
    this.customTemplatesTab = this.page.testSubj.locator('Custom templates');
    // Same node as queryInput (`timelineQueryInput` on QueryStringInput).
    this.kqlTextarea = this.queryInput;
    this.searchContainer = this.page.testSubj.locator('timeline-search-or-filter-search-container');
    this.dataProviders = this.page.testSubj.locator('dataProviders');
    this.rowExpandButton = this.page.testSubj
      .locator('timeline-container')
      .locator('[data-test-subj="docTableExpandToggleColumn"]');
    this.saveButtonTooltipAnchor = this.page.locator(
      'span:has([data-test-subj="timeline-modal-save-timeline"])'
    );
    this.timelineRows = this.timelinesTable.locator('tbody').getByRole('row');
    this.batchActionsButton = this.page.testSubj.locator('batchActions');
    this.superTimelineBadge = this.page.testSubj.locator('timeline-modal-super-timeline-badge');
    this.viewSuperTimelineAction = this.page.testSubj.locator('view-super-timeline-action');
    // Scope to the modal header panel so the bottom-bar favorites button (which is
    // always rendered outside the modal) does not cause false negatives. Match both
    // star variants so not.toBeVisible() is conclusive regardless of favorited state.
    this.addToFavoritesButton = this.panel.locator(
      '[data-test-subj="timeline-favorite-empty-star"], [data-test-subj="timeline-favorite-filled-star"]'
    );
  }

  /** Select a timeline row's checkbox by its title text. */
  async selectTimelineByTitle(title: string) {
    const row = this.timelineRows.filter({ hasText: title });
    await row.getByRole('checkbox').click();
  }

  async navigateToTimelines() {
    await this.page.gotoApp(TIMELINES_URL);
    await this.timelinesTable.waitFor({ timeout: 30_000 });
  }

  async navigateToTemplates() {
    await this.page.gotoApp(TIMELINE_TEMPLATES_URL);
  }

  async open() {
    await this.bottomBarToggle.click();
    await this.panel.waitFor();
  }

  async close() {
    await this.closeButton.click();
    await this.panel.waitFor({ state: 'hidden' });
  }

  async createNew() {
    await this.newTimelineDropdownButton.click();
    await this.createNewTimelineOption.click();
  }

  async saveWithName(name: string) {
    await this.openSaveModalAndSetTitle(name);
    await this.confirmSaveModal();
  }

  async saveAsNew(name: string) {
    await this.openSaveModalAndSetTitle(name);
    await this.saveAsNewSwitch.click();
    await this.confirmSaveModal();
  }

  async addNameAndDescription(title: string, description: string) {
    await this.openSaveModalAndSetTitle(title);
    await this.descriptionInput.fill(description);
    await this.confirmSaveModal();
  }

  private async openSaveModalAndSetTitle(name: string) {
    await this.saveButton.click();
    await this.titleInput.clear();
    await this.titleInput.fill(name);
    await this.titleInput.press('Enter');
  }

  private async confirmSaveModal() {
    await this.saveModalSaveButton.click();
    await this.saveModal.waitFor({ state: 'hidden' });
  }

  async executeKQL(query: string) {
    await this.kqlTextarea.click();
    await this.kqlTextarea.clear();
    // QueryStringInput submits this.props.query (React prop) on Enter,
    // not the DOM value. pressSequentially types character-by-character,
    // giving React time to sync props before Enter fires the submit.
    await this.kqlTextarea.pressSequentially(query);
    await this.kqlTextarea.press('Enter');
  }

  async selectCustomTemplates() {
    await this.timelinesTable.waitFor({ timeout: 30_000 });
    // Wait for the mount-time prepackaged-template install and its refetch to settle
    // (the table leaves its "Loading..." state) before switching tabs. Otherwise that
    // late refetch lands after the custom-tab refetch and repaints the table, detaching
    // the row actions clicked next (flaky #258015).
    await expect(this.timelinesTable).not.toContainText('Loading', { timeout: 30_000 });
    await this.customTemplatesTab.click();
  }

  async createTimelineFromTemplate(templateTitle: string) {
    const templateRow = this.timelinesTable
      .locator('tbody')
      .getByRole('row')
      .filter({ hasText: templateTitle });
    await expect(templateRow).toBeVisible({ timeout: 30_000 });
    await templateRow.locator('[data-test-subj="euiCollapsedItemActionsButton"]').click();
    await this.createFromTemplateButton.click();
  }

  async hoverSaveButton() {
    // EUI wraps disabled buttons in a tooltip anchor <span> that intercepts
    // pointer events, so we hover the wrapper instead of the button itself.
    await this.saveButtonTooltipAnchor.hover();
  }
}
