/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AclObjectDecision } from '@kbn/ols';

/**
 * What the repository decided for the objects of one call, given to every held audit event when
 * the call's audit scope commits. Objects are keyed by `getOlsObjectKey`.
 */
export interface SavedObjectsAuditOutcome {
  /**
   * The objects that object-level security (OLS) denied, with their decisions. An extension logs
   * each held event for one of them as a failure with an OLS reason, never as a success or with
   * an unknown outcome.
   */
  readonly olsDenied: ReadonlyMap<string, AclObjectDecision>;
  /**
   * The objects that the repository left out of the result for a reason other than their own
   * denial. For example, the reference walk drops an object that the caller can reach only
   * through an object that OLS hides. An extension drops each held event for one of them.
   */
  readonly omitted: ReadonlySet<string>;
}

/**
 * Holds the audit events of one repository call until the repository knows the call's outcome
 * ("decide, then commit"). The security extension decides first, then the OLS extension, and each
 * holds its events here instead of writing them. The repository then commits the scope once, from
 * the combined decision, also when the call throws.
 *
 * An extension writes an event at once only when the event does not depend on a later decision.
 * For example, the security extension logs an RBAC denial and throws, so OLS never runs.
 *
 * The events record the authorization decision, not the result of storing the object: a write
 * still logs an `unknown` outcome before it runs.
 */
export interface SavedObjectsAuditScope {
  /**
   * Holds events until the scope commits. Callbacks run once, in the order they were added.
   *
   * @param commit Writes the held events, given the outcome of the call.
   */
  defer(commit: (outcome: SavedObjectsAuditOutcome) => void): void;
}
