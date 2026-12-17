/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { EsqlEditor, KibanaCodeEditorWrapper } from '@kbn/scout';

const TEMPLATE_EDITOR_TEST_SUBJ = 'customContentTemplateEditorContainer';

export class CustomContentPanelPage {
  readonly addCustomPanelAction: Locator;
  readonly createFlyoutTitle: Locator;
  readonly editFlyoutTitle: Locator;
  readonly templateEditorContainer: Locator;
  readonly templateAccordionButton: Locator;
  readonly esqlAccordionButton: Locator;
  readonly applyButton: Locator;
  readonly cancelButton: Locator;
  readonly runPreviewButton: Locator;
  readonly panel: Locator;
  readonly refineWithChatButton: Locator;
  readonly generateWithChatButton: Locator;
  readonly chatInput: Locator;
  readonly chatSubmitButton: Locator;

  private readonly page: ScoutPage;
  private readonly codeEditor: KibanaCodeEditorWrapper;
  private readonly esqlEditor: EsqlEditor;

  constructor(page: ScoutPage) {
    this.page = page;
    this.addCustomPanelAction = page.testSubj.locator('create-action-Custom');
    this.createFlyoutTitle = page.testSubj.locator('customContentCreateFlyoutTitle');
    this.editFlyoutTitle = page.testSubj.locator('customContentEditFlyoutTitle');
    this.templateEditorContainer = page.testSubj.locator(TEMPLATE_EDITOR_TEST_SUBJ);
    this.templateAccordionButton = page.testSubj
      .locator('customContentTemplateSection')
      .getByRole('button', { name: /Template/ });
    this.esqlAccordionButton = page.testSubj
      .locator('customContentEsqlSection')
      .getByRole('button', { name: /Data source/ });
    this.applyButton = page.testSubj.locator('customContentApplyButton');
    this.cancelButton = page.testSubj.locator('customContentCancelButton');
    this.runPreviewButton = page.testSubj.locator('customContentRunPreviewButton');
    this.panel = page.testSubj.locator('customContentPanel');
    this.refineWithChatButton = page.getByRole('button', { name: 'Refine with chat' });
    this.generateWithChatButton = page.testSubj
      .locator('customContentTemplateSection')
      .getByRole('button', { name: 'Generate with chat' });
    this.chatInput = page.testSubj.locator('agentBuilderConversationInputEditor');
    this.chatSubmitButton = page.testSubj.locator('agentBuilderConversationInputSubmitButton');
    this.codeEditor = new KibanaCodeEditorWrapper(page);
    this.esqlEditor = new EsqlEditor(page);
  }

  async openFromAddPanelFlyout() {
    await this.addCustomPanelAction.click();
  }

  private async openAccordionIfClosed(button: Locator) {
    if ((await button.getAttribute('aria-expanded')) === 'true') {
      return;
    }
    await button.click();
    await button
      .and(this.page.getByRole('button', { expanded: true }))
      .waitFor({ state: 'visible' });
  }

  async setTemplate(template: string) {
    await this.openAccordionIfClosed(this.templateAccordionButton);
    await this.codeEditor.waitCodeEditorReady(TEMPLATE_EDITOR_TEST_SUBJ);
    await this.codeEditor.setCodeEditorValue(template, 0);
  }

  async setEsqlQuery(query: string) {
    await this.openAccordionIfClosed(this.esqlAccordionButton);
    await this.esqlEditor.setQuery(query);
  }

  async runPreview() {
    await this.runPreviewButton.click();
  }

  async applyAndClose() {
    await this.applyButton.click();
  }

  async cancel() {
    await this.cancelButton.click();
  }

  async sendChatMessage(message: string) {
    await this.chatInput.click();
    await this.chatInput.fill(message);
    await this.chatSubmitButton.click();
  }

  getPanelIframe() {
    return this.panel.frameLocator('iframe');
  }

  /** Clicks a button of the panel's content, found by its accessible name. */
  async clickPanelButton(name: string) {
    await this.getPanelIframe().getByRole('button', { name, exact: true }).click();
  }
}
