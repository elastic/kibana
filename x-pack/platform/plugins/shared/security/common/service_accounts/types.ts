/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ServiceAccountBoundWorkload,
  ServiceAccountWorkloadBinder,
} from '@kbn/core-security-common';

/**
 * The principal that created an account.
 */
export type ServiceAccountDirectoryCreator = ServiceAccountWorkloadBinder & {
  /** The name of the person behind the principal, for display. For an API key, the key's owner. */
  displayName?: string;
  /** The API key's name, when the account was created with a named API key. */
  apiKeyName?: string;
};

/**
 * A service account as the directory routes report it.
 */
export interface ServiceAccountDirectoryEntry {
  /** Opaque identifier. Its structure differs between backends and must not be parsed. */
  id: string;
  /**
   * The account's name. Elasticsearch accounts have one, as part of their ID. UIAM accounts have
   * none: see `fullName`.
   */
  name?: string;
  /** The account's full name. It is absent when the account has none. */
  fullName?: string;
  /** The account's description. It is absent when the account has none. */
  description?: string;
  /**
   * Role names assigned to the account.
   */
  roles: string[];
  /** Whether the account can authenticate. Always `true` on UIAM, which has no disabled state. */
  enabled: boolean;
  /**
   * Whether this Kibana can exchange the account for a token and act as it.
   *
   * Both backends answer that question, by different means. On UIAM it is the account's
   * `assumable_by` policy naming this project, which UIAM enforces before it will report the
   * account at all, so everything Kibana can see is assumable. On Elasticsearch it is Kibana
   * holding the token it minted, which an account created outside Kibana never had.
   *
   * Binding and execution also require a valid workload binding and a credential that can be
   * exchanged successfully; this directory field alone does not guarantee execution will succeed.
   *
   * Reading one account confirms the answer against Elasticsearch. Listing them does not, so a
   * listed account deleted and recreated outside Kibana keeps a stale `true` until it is opened,
   * and assuming it would fail.
   */
  assumable: boolean;
  /**
   * The principal that created the account, as the backend recorded it. It is absent when the
   * backend recorded no creator, or reported one Kibana cannot read.
   */
  createdBy?: ServiceAccountDirectoryCreator;
  /**
   * How many workloads are bound to the account, across every space. Only the list reports it,
   * and it's absent when the count failed. The count isn't verified, so it's for display only.
   */
  workloadCount?: number;
  // No creation time. Elasticsearch reports `created_at`, but UIAM reports no timestamp of any
  // kind, so the field would be missing on every UIAM account.
}

/**
 * One page of the directory. `nextPage` is the cursor to send back as `after` for the next page,
 * and is absent on the last one.
 */
export interface ListServiceAccountsResponse {
  serviceAccounts: ServiceAccountDirectoryEntry[];
  nextPage?: string;
}

/** Every workload bound to one service account, across spaces. */
export interface ListServiceAccountWorkloadsResponse {
  workloads: ServiceAccountBoundWorkload[];
}

/**
 * The body of a successful delete. `warnings` describes anything the delete left behind, and is
 * empty when it cleaned up everything.
 */
export interface DeleteServiceAccountResponse {
  warnings: string[];
}

/**
 * The `attributes` of the 409 the delete route answers with when the account is still bound to
 * workloads and the caller did not force the delete.
 */
export interface DeleteServiceAccountConflictAttributes {
  workloads: ServiceAccountBoundWorkload[];
}
