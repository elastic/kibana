/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  AclChangeError,
  evaluateAcl,
  prepareAclChange,
  toObjectDecision,
  type AclChange,
  type AclObjectDecision,
  type Principal,
} from '@kbn/ols';
import { createFailClosedOlsExtension } from '@kbn/core-saved-objects-api-server-internal';
import {
  SavedObjectsErrorHelpers,
  getOlsObjectKey,
  type ISavedObjectsOlsExtension,
  type ISavedObjectTypeRegistry,
} from '@kbn/core-saved-objects-server';

/**
 * An access change that the repository audited, as {@link OlsTestExtensionParams.onCommitAudit}
 * receives it.
 */
export interface OlsTestAuditedChange {
  /** The type of the object. */
  type: string;
  /** The ID of the object. */
  id: string;
  /** The change that was stored. */
  change: AclChange;
  /** The caller who made the change, if any. */
  principal?: Principal;
  /** `success` when the change is stored, `unknown` when the result of the write is not known. */
  outcome: 'success' | 'unknown';
}

/**
 * Parameters of {@link createOlsTestExtension}.
 */
export interface OlsTestExtensionParams {
  /** The type registry that the access policies are read from. */
  typeRegistry: ISavedObjectTypeRegistry;
  /** The caller that the extension decides for. Without one, only general access applies. */
  principal?: Principal;
  /** Whether the caller has recovery authority for every type and space. */
  recovery?: boolean;
  /**
   * Called when the repository calls `commitAudit`: once an access change is stored, or when the
   * result of its write is not known. A test uses it to make sure which changes are audited.
   */
  onCommitAudit?: (change: OlsTestAuditedChange) => void;
}

/**
 * Creates an OLS extension for tests that decides with the rules of `@kbn/ols` for one caller,
 * whom the test sets. It needs no Security plugin and no Elasticsearch privileges: feature
 * privileges are not checked, so it decides from the ACL, the caller, and recovery only.
 *
 * Unlike Core's fail-closed extension, it authorizes access changes. Read filters and initial
 * ACLs come from the fail-closed extension, so a new object gets no ACL.
 *
 * @param params See {@link OlsTestExtensionParams}.
 * @returns An enabled OLS extension.
 */
export const createOlsTestExtension = ({
  typeRegistry,
  principal,
  recovery,
  onCommitAudit,
}: OlsTestExtensionParams): ISavedObjectsOlsExtension => {
  const failClosedExtension = createFailClosedOlsExtension(typeRegistry);
  return {
    ...failClosedExtension,

    async authorizeObjects({ operation, objects }) {
      const decisions = new Map<string, AclObjectDecision>();
      for (const { type, id, acl } of objects) {
        const policy = typeRegistry.getAccessPolicy(type);
        if (policy) {
          const decision = evaluateAcl({ policy, acl, principal, recovery });
          decisions.set(getOlsObjectKey(type, id), toObjectDecision(decision, operation));
        }
      }
      return decisions;
    },

    async authorizeAclChange({ type, id, current, change }) {
      const policy = typeRegistry.getAccessPolicy(type);
      if (!policy) {
        throw SavedObjectsErrorHelpers.createBadRequestError(
          `Type ${type} does not support object-level security (OLS)`
        );
      }
      try {
        const { next } = prepareAclChange({
          policy,
          current,
          decision: evaluateAcl({ policy, acl: current, principal, recovery }),
          principal,
          change,
          enabled: true,
          now: new Date().toISOString(),
        });
        return {
          next,
          warnings: [],
          commitAudit: (outcome = 'success') =>
            onCommitAudit?.({ type, id, change, principal, outcome }),
        };
      } catch (error) {
        if (!(error instanceof AclChangeError)) {
          throw error;
        }
        // The same errors as the Security plugin's extension returns.
        switch (error.code) {
          case 'not_found':
            throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
          case 'forbidden':
            throw SavedObjectsErrorHelpers.decorateForbiddenError(error);
          case 'conflict':
            throw SavedObjectsErrorHelpers.decorateConflictError(error);
          default:
            throw SavedObjectsErrorHelpers.createBadRequestError(error.message);
        }
      }
    },
  };
};
