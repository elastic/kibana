/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Thrown when a task isn't the one the caller expected, or holds no API key to build a request. */
export class TaskFakeRequestError extends Error {
  constructor(id: string, reason: string) {
    super(`Unable to build a request for task "${id}": ${reason}`);
    this.name = 'TaskFakeRequestError';
  }
}
