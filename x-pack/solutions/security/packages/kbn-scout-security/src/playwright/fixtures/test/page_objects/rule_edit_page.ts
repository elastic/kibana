/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { APP_LOAD_TIMEOUT_MS } from '../../../constants/timeouts';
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
  readonly scheduleTab: Locator;
  readonly scheduleStep: Locator;
  readonly scheduleFromDateMath: Locator;
  readonly scheduleToDateMath: Locator;

  constructor(private readonly page: ScoutPage) {
    this.saveButton = this.page.testSubj.locator('ruleEditSubmitButton');
    this.eqlQueryInput = this.page.testSubj.locator('eqlQueryBarTextInput');
    const { modal, confirmButton } = getSaveWithErrorsModal(this.page);
    this.saveWithWarningsModal = modal;
    this.saveWithWarningsConfirmButton = confirmButton;
    this.ruleDetailsAboutSection = this.page.testSubj.locator('aboutRule');
    this.scheduleTab = this.page.testSubj.locator('edit-rule-schedule-tab');
    this.scheduleStep = this.page.testSubj.locator('stepScheduleRule');
    this.scheduleFromDateMath = this.page.testSubj.locator(
      'detectionEngineStepScheduleRuleFromDateMath'
    );
    this.scheduleToDateMath = this.page.testSubj.locator(
      'detectionEngineStepScheduleRuleToDateMath'
    );
  }

  async navigate(ruleId: string): Promise<void> {
    await this.page.gotoApp(`security/rules/id/${ruleId}/edit`);
    await this.saveButton.waitFor({ state: 'visible', timeout: APP_LOAD_TIMEOUT_MS });
  }

  async openScheduleTab(): Promise<void> {
    await this.scheduleTab.click();
    await this.scheduleStep.waitFor({ state: 'visible' });
  }

  async save(): Promise<void> {
    await this.saveButton.click();
  }

  async confirmSaveWithWarnings(): Promise<void> {
    await this.saveWithWarningsConfirmButton.click();
  }
}
