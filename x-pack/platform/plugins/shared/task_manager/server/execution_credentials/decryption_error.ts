/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionCredentialError } from './errors';

/**
 * Thrown when a stored execution credential exists but its encrypted payload cannot be
 * decrypted (for example, after an encryption key rotation), signaling that the credential
 * must be repaired via `replace`.
 */
export class ExecutionCredentialDecryptionError extends ExecutionCredentialError {
  constructor(credentialId: string, reason: string) {
    super(credentialId, `unable to decrypt credential secrets: ${reason}`);
    this.name = 'ExecutionCredentialDecryptionError';
  }
}
