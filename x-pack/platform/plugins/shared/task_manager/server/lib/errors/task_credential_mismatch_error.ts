/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A decrypted credential that matches neither read of the task, so the task changed meanwhile. */
export class TaskCredentialMismatchError extends Error {
  constructor(taskId: string) {
    super(`Unable to decrypt the task API keys for task ${taskId}`);
  }
}
