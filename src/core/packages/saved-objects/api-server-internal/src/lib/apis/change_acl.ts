/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ACL_FIELD, toAclSource, type AclChange } from '@kbn/ols';
import { isSupportedEsServer } from '@kbn/core-elasticsearch-server-internal';
import { encodeHitVersion } from '@kbn/core-saved-objects-base-server-internal';
import {
  SavedObjectsErrorHelpers,
  type OlsCommitAudit,
  type SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import type {
  SavedObjectsChangeAclOptions,
  SavedObjectsChangeAclResponse,
} from '@kbn/core-saved-objects-api-server';
import {
  createStaleWriteConflictError,
  isFoundGetResponse,
  rawDocExistsInNamespace,
} from './utils';
import type { RepositoryAuditScope } from './helpers';
import type { ApiExecutionContext } from './types';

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
  { registry, helpers, allowedTypes, client, serializer, logger }: ApiExecutionContext
): Promise<SavedObjectsChangeAclResponse> => {
  const { common: commonHelper, ols: olsHelper } = helpers;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  if (!allowedTypes.includes(type)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }

  // Refused before any read: nobody could authorize the change, and the answer says nothing about
  // the object. That includes disabled OLS, in which every change is refused.
  olsHelper.ensureAclSupported(type);

  const { body, statusCode, headers } = await client.get<SavedObjectsRawDocSource>(
    {
      id: serializer.generateRawId(namespace, type, id),
      index: commonHelper.getIndexForType(type),
    },
    { ignore: [404], meta: true }
  );
  if (statusCode === 404 && !isSupportedEsServer(headers)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError(type, id);
  }
  if (!isFoundGetResponse(body) || !rawDocExistsInNamespace(registry, body, namespace)) {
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

  // The version is compared only after both decisions. A stale version would otherwise tell a
  // caller who cannot view the object, or who lacks the privileges for it, that the object exists.
  if (options.version !== encodeHitVersion(body)) {
    throw createStaleWriteConflictError(type, id);
  }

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
        if_seq_no: body._seq_no,
        if_primary_term: body._primary_term,
        refresh: options.refresh ?? 'wait_for',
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
      if (SavedObjectsErrorHelpers.isEsUnavailableError(error)) {
        // The write may be stored even though its reply was lost, so the change is audited with
        // an unknown outcome.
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
