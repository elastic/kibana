/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The automation a request names is not one of the AI index's. Answered with a 404. */
export class RunSettingsWorkflowNotFoundError extends Error {
  constructor(workflowId: string) {
    super(`'${workflowId}' is not an automation of this AI index`);
    this.name = 'RunSettingsWorkflowNotFoundError';
  }
}
