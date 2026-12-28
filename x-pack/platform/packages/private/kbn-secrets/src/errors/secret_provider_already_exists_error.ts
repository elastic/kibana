/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A secret provider with this id already exists in the space. */
export class SecretProviderAlreadyExistsError extends Error {
  constructor(public readonly providerId: string) {
    super(`A secret provider with the id "${providerId}" already exists`);
    this.name = 'SecretProviderAlreadyExistsError';
  }
}
