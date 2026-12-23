/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const WORKFLOWS_UPDATED_ON_EXISTING_MIGRATION = i18n.translate(
  'xpack.securitySolution.siemMigrations.workflowsService.create.updatedOnExistingMigration',
  {
    defaultMessage:
      'These stories already belong to another migration. They were updated there, and no new migration was created.',
  }
);

/** The upload updated stories that already belong to another migration, so the new migration was removed. */
export class WorkflowsAlreadyMigratedError extends Error {
  constructor() {
    super(WORKFLOWS_UPDATED_ON_EXISTING_MIGRATION);
    this.name = 'WorkflowsAlreadyMigratedError';
  }
}
