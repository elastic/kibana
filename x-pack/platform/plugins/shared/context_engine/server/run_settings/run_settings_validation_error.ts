/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A run settings request that cannot be applied as asked. Answered with a 400. */
export class RunSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunSettingsValidationError';
  }
}
