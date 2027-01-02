/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { APP_LOAD_TIMEOUT_MS } from '../../../constants/timeouts';
import { KqlQueryBar } from './helpers/kql_query_bar';
import { getSaveWithErrorsModal } from './helpers/save_with_errors_modal';

/**
 * Detection rule edit page (`/app/security/rules/id/<id>/edit`) and its save flow.
 */
export class RuleEditPage {
  readonly saveButton: Locator;
  readonly eqlQueryInput: Locator;
  readonly saveWithWarningsModal: Locator;
  readonly saveWithWarningsConfirmButton: Locator;
  readonly ruleDetailsAboutSection: Locator;
  readonly kqlQueryBar: KqlQueryBar;

  constructor(private readonly page: ScoutPage) {
    this.saveButton = this.page.testSubj.locator('ruleEditSubmitButton');
    this.eqlQueryInput = this.page.testSubj.locator('eqlQueryBarTextInput');
    const { modal, confirmButton } = getSaveWithErrorsModal(this.page);
    this.saveWithWarningsModal = modal;
    this.saveWithWarningsConfirmButton = confirmButton;
    this.ruleDetailsAboutSection = this.page.testSubj.locator('aboutRule');
    this.kqlQueryBar = new KqlQueryBar(this.page);
  }

  /** The toasts of the global toast list. */
  public get toasts(): Locator {
    return this.page.components.toast().toasts;
  }

  async navigate(ruleId: string): Promise<void> {
    await this.page.gotoApp(`security/rules/id/${ruleId}/edit`);
    await this.saveButton.waitFor({ state: 'visible', timeout: APP_LOAD_TIMEOUT_MS });
  }

  /** Toasts sit on top of the submit button, so they are dismissed before saving. */
  async save(): Promise<void> {
    await this.page.components.toast().closeAll();
    await this.saveButton.click();
  }

  async confirmSaveWithWarnings(): Promise<void> {
    await this.saveWithWarningsConfirmButton.click();
  }
}
