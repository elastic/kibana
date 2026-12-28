/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The stored credentials no longer decrypt, for example after the encryption key changed. */
export class SecretProviderUndecryptableError extends Error {
  constructor(public readonly providerId: string) {
    super(
      `The credentials of secret provider "${providerId}" can no longer be decrypted. Replace them.`
    );
    this.name = 'SecretProviderUndecryptableError';
  }
}
