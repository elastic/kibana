/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';

/**
 * Exceptions tab of the rule details page (`/security/rules/id/<id>/rule_exceptions`): the viewer
 * that lists the exception items of the rule, its search box and the actions of an item.
 */
export class RuleExceptionsTabPage {
  readonly items: Locator;
  readonly itemNames: Locator;
  readonly itemConditions: Locator;
  readonly noExceptionsPrompt: Locator;
  readonly noSearchResultsPrompt: Locator;
  readonly addExceptionFromHeaderButton: Locator;
  readonly searchBox: Locator;
  private readonly editItemMenuItem: Locator;
  private readonly deleteItemMenuItem: Locator;
  private readonly deleteConfirmModal: Locator;

  constructor(private readonly page: ScoutPage) {
    this.items = this.page.testSubj.locator('exceptionItemContainer');
    this.itemNames = this.page.testSubj.locator('exceptionItemCardHeader-title');
    this.itemConditions = this.page.testSubj.locator('exceptionItemCardConditions-condition');
    this.noExceptionsPrompt = this.page.testSubj.locator('exceptionItemViewerEmptyPrompts-empty');
    this.noSearchResultsPrompt = this.page.testSubj.locator(
      'exceptionItemViewerEmptyPrompts-emptySearch'
    );
    this.addExceptionFromHeaderButton = this.page.testSubj.locator(
      'exceptionsHeaderAddExceptionBtn'
    );
    this.searchBox = this.page.testSubj.locator('exceptionsViewerSearchBar');
    this.editItemMenuItem = this.page.testSubj.locator('exceptionItemCardHeader-actionItem-edit');
    this.deleteItemMenuItem = this.page.testSubj.locator(
      'exceptionItemCardHeader-actionItem-delete'
    );
    this.deleteConfirmModal = this.page.testSubj.locator('exceptionItemDeleteConfirmModal');
  }

  /**
   * Types into the search box one character at a time, like a user. The box is incremental, so
   * every character searches.
   */
  async search(text: string): Promise<void> {
    await this.searchBox.clear();
    await this.searchBox.pressSequentially(text);
  }

  /** The card of the item with this name. */
  private itemCard(name: string): Locator {
    return this.items.filter({ hasText: name });
  }

  async openEditFlyout(name: string): Promise<void> {
    await this.itemCard(name).getByTestId('exceptionItemCardHeader-actionButton').click();
    await this.editItemMenuItem.click();
  }

  /** Removes the item with this name and confirms the dialog. */
  async deleteItem(name: string): Promise<void> {
    await this.itemCard(name).getByTestId('exceptionItemCardHeader-actionButton').click();
    await this.deleteItemMenuItem.click();
    await this.deleteConfirmModal.getByTestId('confirmModalConfirmButton').click();
  }
}
