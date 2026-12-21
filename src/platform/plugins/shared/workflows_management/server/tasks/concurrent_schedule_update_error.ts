/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Another save created the scheduled task first, and it is not for the yaml this save wrote. */
export class ConcurrentScheduleUpdateError extends Error {
  constructor(workflowId: string) {
    super(`The scheduled task of workflow ${workflowId} was created by another save`);
    this.name = 'ConcurrentScheduleUpdateError';
  }
}
