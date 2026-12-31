/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ACL_FIELD, toAclSource, type AclChange } from '@kbn/ols';
import { encodeHitVersion } from '@kbn/core-saved-objects-base-server-internal';
import { SavedObjectsErrorHelpers, type OlsCommitAudit } from '@kbn/core-saved-objects-server';
import type {
  SavedObjectsChangeAclOptions,
  SavedObjectsChangeAclResponse,
} from '@kbn/core-saved-objects-api-server';
import { createStaleWriteConflictError, rawDocExistsInNamespace } from './utils';
import { DEFAULT_REFRESH_SETTING } from '../constants';
import type { RepositoryAuditScope } from './helpers';
import type { ApiExecutionContext } from './types';

/**
 * Whether Elasticsearch answered a write with a refusal, so the write is not stored: a bad
 * request, missing credentials or privileges, a missing index, a document that is too large, or
 * too many requests. A 404 that did not come from Elasticsearch is an unavailable error, so it does
 * not count.
 *
 * @param error The error of the write, decorated by the repository's Elasticsearch client.
 * @returns `true` when the write is known not to be stored.
 */
const isRefusedByElasticsearch = (error: Error) =>
  SavedObjectsErrorHelpers.isBadRequestError(error) ||
  SavedObjectsErrorHelpers.isEsCannotExecuteScriptError(error) ||
  SavedObjectsErrorHelpers.isNotAuthorizedError(error) ||
  SavedObjectsErrorHelpers.isForbiddenError(error) ||
  SavedObjectsErrorHelpers.isNotFoundError(error) ||
  SavedObjectsErrorHelpers.isRequestEntityTooLargeError(error) ||
  SavedObjectsErrorHelpers.isTooManyRequestsError(error);

/**
 * Parameters of {@link performChangeAcl}.
 */
export interface PerformChangeAclParams {
  /** The object type. */
  type: string;
  /** The object ID. */
  id: string;
  /** The requested access change. */
  change: AclChange;
  /** The options of the call, with the version that the change was prepared against. */
  options: SavedObjectsChangeAclOptions;
  /** The audit scope of the call. */
  auditScope: RepositoryAuditScope;
}

/**
 * Changes the access of one object. It is the only write that replaces a stored ACL.
 *
 * The OLS extension authorizes the change against the stored document, and the write is bound to
 * that document, so a concurrent change gets a conflict. The change is audited only once it is
 * stored.
 *
 * The caller's version is compared last, after the extension has decided the change in full. A
 * caller who cannot view the object, or who lacks the privileges for it, then gets the same answer
 * for a stale version as for a current one.
 *
 * @param params See {@link PerformChangeAclParams}.
 * @param context The API execution context of the repository.
 * @returns The object's new version, its new ACL, and warnings about the change.
 * @throws A bad request error when the repository has no OLS extension, when the type has no
 *   access policy, when OLS is disabled, or when the extension refuses the change. A not found
 *   error when the object does not exist in the namespace, or when the caller cannot view it. A
 *   forbidden error when the caller can view the object but cannot make the change. A stale-write
 *   conflict error when the object changed since the version in `options`.
 */
export const performChangeAcl = async (
  { type, id, change, options, auditScope }: PerformChangeAclParams,
  { registry, helpers, allowedTypes, client, logger }: ApiExecutionContext
): Promise<SavedObjectsChangeAclResponse> => {
  const { common: commonHelper, ols: olsHelper, preflight: preflightHelper } = helpers;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  if (!allowedTypes.includes(type)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }

  // Refused before any read: nobody could authorize the change, and the answer says nothing about
  // the object. That includes disabled OLS, in which every change is refused.
  olsHelper.ensureAclSupported(type);

  // The read does not check the namespace, so the object must also be in the namespace.
  const { rawDocSource: body } = await preflightHelper.preflightGetDocForUpdate({
    type,
    id,
    namespace,
  });
  if (!body || !rawDocExistsInNamespace(registry, body, namespace)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }

  const object = { type, id, source: body._source };
  const olsDecisions = await olsHelper.authorize('view', namespace, [object], auditScope);
  const olsError = olsHelper.getError(olsDecisions, object);
  if (olsError) {
    throw olsError;
  }

  // The view decision above reads only the ACL. The extension decides the change in full here,
  // with the caller's privileges for the type and the space.
  const { next, warnings, commitAudit } = await olsHelper.authorizeChange(
    namespace,
    object,
    change
  );

  // The version is checked only after both decisions. A stale version would otherwise tell a
  // caller who cannot view the object, or who lacks the privileges for it, that the object exists.
  // The write is bound to the document that was read, as every write that OLS checks is: a
  // malformed version is a 400, and the version of another document is the stale 409.
  if (!options.version) {
    // The version is required. `getWriteVersion` skips an empty one, as for writes whose version
    // is optional, so the change would apply to whatever document was read.
    throw SavedObjectsErrorHelpers.createBadRequestError('A version is required to change access');
  }
  const { versionProperties } = olsHelper.getWriteVersion({
    type,
    id,
    document: body,
    version: options.version,
    keepsAcl: true,
  });

  // Committed before the write, as in every other write: an audit failure then fails the call
  // before anything is stored.
  auditScope.commit();

  // An access change is not a content edit: everything except the ACL stays byte for byte,
  // including encrypted attributes and `updated_at`. Dotted root keys are removed, so they cannot
  // keep revoked grants alive next to the new ACL.
  const source = Object.fromEntries(
    Object.entries(body._source).filter(
      ([key]) => key !== ACL_FIELD && !key.startsWith(`${ACL_FIELD}.`)
    )
  );
  const response = await client
    .index(
      {
        id: body._id,
        index: commonHelper.getIndexForType(type),
        document: { ...source, [ACL_FIELD]: toAclSource(next) },
        ...versionProperties,
        refresh: options.refresh ?? DEFAULT_REFRESH_SETTING,
        require_alias: true,
      },
      // A retry would send the same sequence number. If the first attempt was stored, the retry
      // reports a conflict for the caller's own change. Without retries, a lost reply is an
      // unavailable error, whose result is unknown.
      { maxRetries: 0 }
    )
    .catch((error) => {
      if (SavedObjectsErrorHelpers.isConflictError(error)) {
        // Elasticsearch refused the write, because the document changed after it was read. The
        // change is not stored, so it is not audited.
        throw createStaleWriteConflictError(type, id);
      }
      if (!isRefusedByElasticsearch(error)) {
        // Only Elasticsearch's own refusal shows that the change is not stored. After any other
        // error, such as a timeout, a lost connection, or a 502 from a proxy, the change can be
        // stored even though its reply was lost, so it is audited with an unknown outcome.
        commitAuditSafely(commitAudit, 'unknown');
      }
      throw error;
    });

  // The change is stored, so it is audited.
  commitAuditSafely(commitAudit, 'success');

  return {
    type,
    id,
    version: encodeHitVersion(response),
    acl: next,
    warnings,
  };

  /**
   * Writes the audit events of the change. The write was sent by then, so a failure to log them
   * must not fail the call.
   */
  function commitAuditSafely(commit: OlsCommitAudit, outcome: 'success' | 'unknown') {
    try {
      commit(outcome);
    } catch (error) {
      logger.error(
        `Failed to write the audit events of the access change of ${type}:${id}: ${error.message}`
      );
    }
  }
};
