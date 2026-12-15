/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CasesComponent, type ScoutPage } from '@kbn/scout';
import { DATA_LOAD_TIMEOUT_MS } from '../../../constants/timeouts';

/**
 * The Cases UI as Security opens it: the generic `CasesComponent` of `@kbn/scout` with the
 * Security data-load budget, plus navigation to a case in the Security app.
 */
export class SecurityCasesPage extends CasesComponent {
  constructor(page: ScoutPage) {
    super(page, { timeout: DATA_LOAD_TIMEOUT_MS });
  }

  async navigateToCase(caseId: string): Promise<void> {
    await this.page.gotoApp(`security/cases/${caseId}`);
    await this.waitForCaseView();
  }
}
