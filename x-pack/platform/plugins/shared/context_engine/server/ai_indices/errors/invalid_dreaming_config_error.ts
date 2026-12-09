/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The dreaming config a save would store, after its budget tier is applied, is not valid. */
export class InvalidDreamingConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDreamingConfigError';
  }
}
