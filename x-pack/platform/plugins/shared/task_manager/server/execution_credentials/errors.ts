/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Thrown when an execution credential operation violates owner or binding invariants. */
export class ExecutionCredentialError extends Error {
  public readonly credentialId: string;

  constructor(credentialId: string, reason: string) {
    super(`Cannot use execution credential "${credentialId}": ${reason}`);
    this.name = 'ExecutionCredentialError';
    this.credentialId = credentialId;
  }
}
