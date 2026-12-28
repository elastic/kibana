/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * A reason an alert count cannot be made that is not a problem with the definition: reported in
 * `errors` as given, without being logged as an error.
 */
export class AlertCountSourceError extends Error {
  constructor(
    public readonly kind: 'failed' | 'limitReached',
    public readonly detail: { status: number | null; reason: string }
  ) {
    super(detail.reason);
    this.name = 'AlertCountSourceError';
  }
}
