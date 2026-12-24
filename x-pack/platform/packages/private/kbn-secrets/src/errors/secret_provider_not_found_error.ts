/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** No secret provider with this id exists in the space. */
export class SecretProviderNotFoundError extends Error {
  constructor(public readonly providerId: string) {
    super(`Secret provider "${providerId}" not found`);
    this.name = 'SecretProviderNotFoundError';
  }
}
