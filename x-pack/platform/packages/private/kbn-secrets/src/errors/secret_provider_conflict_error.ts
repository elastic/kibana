/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The secret provider changed after it was read, so the write was refused. */
export class SecretProviderConflictError extends Error {
  constructor(public readonly providerId: string) {
    super(`Secret provider "${providerId}" was changed by another request. Try again.`);
    this.name = 'SecretProviderConflictError';
  }
}
