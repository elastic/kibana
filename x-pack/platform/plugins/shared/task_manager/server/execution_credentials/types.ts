/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';

/**
 * Shared API-key credential payload, aligned with the ResponseOps shared
 * execution credential model (`ExecutionCredential`).
 */
export interface ApiKeys {
  /** True when the caller supplied their own API key and Kibana must not invalidate it. */
  createdByUser: boolean;
  es?: { id: string; encoded: string };
  uiam?: { id?: string; secret: string; external: boolean };
}

/**
 * Discriminated union for stored execution credentials.
 * Currently only `api_keys` is written; `service_account` is reserved for future alignment.
 */
export type ExecutionCredential =
  | { type: 'api_keys'; keys: ApiKeys }
  | {
      type: 'service_account';
      workloadType: string;
      workloadId: string;
      spaceId: string;
      expectedServiceAccountId: string | null;
    };

/** Binding metadata describing the owner and domain object a credential belongs to. */
export interface ExecutionCredentialExpectation {
  /** Must be registered via `taskManager.registerCredentialOwner`. */
  ownerType: string;
  /** Non-empty map of defined entries that must match the stored credential's params. */
  params: Readonly<Record<string, unknown>>;
}

/** Options when minting or replacing a stored credential from an authenticated request. */
export interface ExecutionCredentialWriteOpts {
  request: KibanaRequest;
  cloneApiKey?: boolean;
}

/**
 * Internal credential store contract exposed on `taskManager.credentials`.
 *
 * @internal
 */
export interface ExecutionCredentialStoreContract {
  create(
    id: string,
    input: ExecutionCredentialExpectation,
    opts: ExecutionCredentialWriteOpts
  ): Promise<void>;
  replace(
    id: string,
    expected: ExecutionCredentialExpectation,
    opts: ExecutionCredentialWriteOpts
  ): Promise<void>;
  removeIfExists(
    id: string,
    expected: Pick<ExecutionCredentialExpectation, 'ownerType'>
  ): Promise<void>;
  getFakeRequest(id: string, expected: ExecutionCredentialExpectation): Promise<KibanaRequest>;
}
