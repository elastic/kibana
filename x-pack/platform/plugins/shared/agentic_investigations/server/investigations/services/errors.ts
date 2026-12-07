/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export class InvalidTagsError extends Error {
  constructor(public readonly errors: Array<{ input: string; error: string }>) {
    super(errors.map(({ error }) => error).join('; '));
    this.name = 'InvalidTagsError';
  }
}

export class MissingDismissReasonError extends Error {
  constructor() {
    super('dismiss_reason is required when closing an investigation that has pending proposals');
    this.name = 'MissingDismissReasonError';
  }
}
