/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Another save created the scheduled task first, and it is not for the yaml this save wrote. */
export class ConcurrentScheduleUpdateError extends Error {
  constructor(workflowId: string) {
    super(`The scheduled task of workflow ${workflowId} was created by another save`);
    this.name = 'ConcurrentScheduleUpdateError';
  }
}
