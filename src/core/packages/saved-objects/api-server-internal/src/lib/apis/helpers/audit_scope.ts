/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { AclObjectDecision } from '@kbn/ols';
import type {
  SavedObjectsAuditOutcome,
  SavedObjectsAuditScope,
} from '@kbn/core-saved-objects-server';

/**
 * The audit scope of one repository call. The repository records what it decided for each object,
 * and {@link runInAuditScope} commits the scope once when the call ends, so that a call that throws
 * still writes its held events.
 */
export class RepositoryAuditScope implements SavedObjectsAuditScope {
  private readonly commits: Array<(outcome: SavedObjectsAuditOutcome) => void> = [];
  private readonly olsDenied = new Map<string, AclObjectDecision>();
  private readonly omitted = new Set<string>();
  private committed = false;

  /** {@inheritDoc SavedObjectsAuditScope.defer} */
  public defer(commit: (outcome: SavedObjectsAuditOutcome) => void) {
    if (this.committed) {
      throw new Error('The audit scope has already been committed');
    }
    this.commits.push(commit);
  }

  /**
   * Records the decisions that object-level security (OLS) denied.
   *
   * @param decisions The decisions of one `authorizeObjects` call, keyed by `getOlsObjectKey`.
   */
  public recordOlsDecisions(decisions: ReadonlyMap<string, AclObjectDecision>) {
    for (const [key, decision] of decisions) {
      if (decision.status !== 'allowed') {
        this.olsDenied.set(key, decision);
      }
    }
  }

  /**
   * Records an object that the repository left out of the result for a reason other than its own
   * denial.
   *
   * @param key The object's key, from `getOlsObjectKey`.
   */
  public recordOmitted(key: string) {
    this.omitted.add(key);
  }

  /**
   * Writes the held events. It runs once; a later call does nothing. Every callback runs, so that
   * one failing extension cannot drop another one's events.
   *
   * @throws The first error a callback threw, after all callbacks have run.
   */
  public commit() {
    if (this.committed) {
      return;
    }
    this.committed = true;

    const outcome: SavedObjectsAuditOutcome = { olsDenied: this.olsDenied, omitted: this.omitted };
    let firstError: unknown;
    for (const commit of this.commits) {
      try {
        commit(outcome);
      } catch (error) {
        firstError ??= error;
      }
    }
    if (firstError !== undefined) {
      throw firstError;
    }
  }
}

/**
 * Runs one repository call in its own audit scope and commits the scope when the call ends.
 *
 * An audit failure fails a call that succeeded, as it does when an extension writes its events at
 * once. When the call has already thrown, its own error wins, and the audit failure is logged.
 *
 * @param logger Logs an audit failure that the call's own error hides.
 * @param operation The call. It passes the scope to the extensions it calls.
 * @returns The call's result.
 * @throws The call's error, or the audit failure of a call that succeeded.
 */
export const runInAuditScope = async <T>(
  logger: Logger,
  operation: (auditScope: RepositoryAuditScope) => Promise<T>
): Promise<T> => {
  const auditScope = new RepositoryAuditScope();
  let result: T;
  try {
    result = await operation(auditScope);
  } catch (error) {
    try {
      auditScope.commit();
    } catch (auditError) {
      logger.error(`Failed to write saved objects audit events: ${auditError.message}`);
    }
    throw error;
  }
  auditScope.commit();
  return result;
};
