/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Bad caller input rather than a failure, so routes can answer 400 instead of 500. */
export class InvalidStartedAfterError extends Error {
  constructor(startedAfter: string) {
    super(
      `startedAfter "${startedAfter}" is not an ISO date or date math expression; ` +
        'the Workflows API would ignore it and return every execution.'
    );
    this.name = 'InvalidStartedAfterError';
  }
}
