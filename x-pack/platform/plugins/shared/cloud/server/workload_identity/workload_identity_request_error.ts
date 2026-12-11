/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A failed request to the Workload Identity Issuer, with whether a retry may succeed. */
export class WorkloadIdentityRequestError extends Error {
  constructor(
    message: string,
    /** Whether another attempt may succeed: network failures, 429 and 5xx answers. */
    public readonly retryable: boolean,
    public readonly status?: number,
    public readonly code?: string
  ) {
    super(message);
    this.name = 'WorkloadIdentityRequestError';
  }
}
