/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { AclChange, AclObjectDecision, AclWarning, InitialAccess, StoredAcl } from '@kbn/ols';
import {
  decodeRequestVersion,
  readAclFromRawSource,
} from '@kbn/core-saved-objects-base-server-internal';
import {
  SavedObjectsErrorHelpers,
  getOlsObjectKey,
  type ISavedObjectsOlsExtension,
  type ISavedObjectTypeRegistry,
  type OlsCommitAudit,
  type OlsRepositoryOperation,
  type SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { createStaleWriteConflictError, getExpectedVersionProperties } from '../utils';
import type { RepositoryAuditScope } from './audit_scope';

export type IOlsHelper = Pick<OlsHelper, keyof OlsHelper>;

/**
 * An object to authorize, with the raw document source that its ACL, name, and spaces are read
 * from.
 */
export interface OlsHelperObject {
  /** The object's type. */
  type: string;
  /** The object's ID. */
  id: string;
  /** The raw document source, with every root key, as Elasticsearch returned it. */
  source?: SavedObjectsRawDocSource;
}

/**
 * Returns the namespace that object-level security checks a created or overwritten object in:
 * the first of its initial spaces, or the namespace of the call. A type with an access policy is
 * `multiple-isolated`, so its object is in one space.
 *
 * @param namespace The namespace of the call.
 * @param initialNamespaces The spaces the caller asked to create the object in, if any.
 * @returns The namespace ID of that space.
 */
export function getCreateNamespace(namespace: string | undefined, initialNamespaces?: string[]) {
  return initialNamespaces?.length
    ? SavedObjectsUtils.namespaceStringToId(initialNamespaces[0])
    : namespace;
}

/**
 * A document that a write read before it, with the sequence number and primary term that
 * Elasticsearch returned for it.
 */
export interface OlsHelperReadDocument {
  /** The document's sequence number. */
  _seq_no?: number;
  /** The document's primary term. */
  _primary_term?: number;
  /** The raw document source, with every root key, as Elasticsearch returned it. */
  _source?: SavedObjectsRawDocSource;
}

/**
 * The concurrency control of one write, from {@link OlsHelper.getWriteVersion}.
 */
export interface OlsWriteVersion {
  /** The `if_seq_no` and `if_primary_term` to send with the write, or none. */
  versionProperties: { if_seq_no?: number; if_primary_term?: number };
  /**
   * Whether the write is bound to the document it read. A conflict on a bound write means that
   * the document changed after it was read.
   */
  isBound: boolean;
  /**
   * Whether the write must create the object and fail with a conflict when the ID is taken: no
   * object was found, the type has an access policy, and the caller sent no version. An object
   * created in between would otherwise be replaced, ACL included.
   */
  createOnly: boolean;
}

/**
 * Applies platform object-level security (OLS) in repository operations. A type is enforced when it
 * has an access policy, and the repository has an OLS extension that is enabled. Repositories built
 * without the extension are system paths.
 */
export class OlsHelper {
  private readonly registry: ISavedObjectTypeRegistry;
  private readonly olsExtension?: ISavedObjectsOlsExtension;

  constructor({
    registry,
    olsExtension,
  }: {
    registry: ISavedObjectTypeRegistry;
    olsExtension?: ISavedObjectsOlsExtension;
  }) {
    this.registry = registry;
    this.olsExtension = olsExtension;
  }

  /**
   * Whether repository operations on a type enforce object-level security.
   *
   * @param type The object type.
   * @returns `true` when the type has an access policy and the OLS extension is enabled.
   */
  public isEnforced(type: string) {
    return !!this.olsExtension?.enabled && !!this.registry.getAccessPolicy(type);
  }

  /**
   * Whether a type has an access policy, whether or not OLS is enabled or the repository has the
   * OLS extension. Writes keep the ACLs of such a type on every repository.
   *
   * @param type The object type.
   * @returns `true` when the type has an access policy.
   */
  public hasAccessPolicy(type: string) {
    return !!this.registry.getAccessPolicy(type);
  }

  /**
   * Rejects an operation that object-level security cannot protect yet, when any of its types is
   * enforced.
   *
   * @param types The types the operation covers.
   * @param operation The operation's name, for the error message.
   * @throws A bad request error naming the first enforced type.
   */
  public rejectUnsupported(types: string[], operation: string) {
    const enforcedType = types.find((type) => this.isEnforced(type));
    if (enforcedType) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        `${operation} is not supported for type ${enforcedType}, which has an access policy`
      );
    }
  }

  /**
   * Decides an operation for every object of an enforced type, and records the denials in the
   * audit scope. Core calls it after the security extension has decided the same call. Objects
   * without a decision are allowed.
   *
   * @param operation The operation to decide.
   * @param namespace The namespace of the call.
   * @param objects The objects to decide, found in that namespace.
   * @param auditScope The audit scope of the call.
   * @returns The decisions, keyed by `getOlsObjectKey`.
   * @throws A general error when an enforced object has no stored document, or when the extension
   * returns no decision for an enforced object.
   */
  public async authorize(
    operation: OlsRepositoryOperation,
    namespace: string | undefined,
    objects: OlsHelperObject[],
    auditScope: RepositoryAuditScope
  ): Promise<Map<string, AclObjectDecision>> {
    const enforcedObjects = objects.filter(({ type }) => this.isEnforced(type));
    if (!this.olsExtension || enforcedObjects.length === 0) {
      return new Map();
    }

    // An object without its stored document has no ACL to read. Deciding it as an object without
    // an ACL would give it the default access, so it would fail open.
    const unread = enforcedObjects.find(({ source }) => !source);
    if (unread) {
      throw SavedObjectsErrorHelpers.decorateGeneralError(
        new Error(`No stored document for ${unread.type}:${unread.id}`)
      );
    }

    const decisions = await this.olsExtension.authorizeObjects({
      operation,
      namespace,
      objects: enforcedObjects.map(({ type, id, source }) => ({
        type,
        id,
        name: SavedObjectsUtils.getName(this.registry.getNameAttribute(type), {
          attributes: source?.[type],
        }),
        namespaces: source?.namespaces,
        acl: readAclFromRawSource(source),
      })),
      auditScope,
    });

    // A missing decision is a provider bug. Reading it as allowed would fail open.
    const undecided = enforcedObjects.find(
      ({ type, id }) => !decisions.has(getOlsObjectKey(type, id))
    );
    if (undecided) {
      throw SavedObjectsErrorHelpers.decorateGeneralError(
        new Error(`No object-level security decision for ${undecided.type}:${undecided.id}`)
      );
    }

    auditScope.recordOlsDecisions(decisions);
    return decisions;
  }

  /**
   * Returns the error for a denied object. An object the caller cannot view is reported as
   * missing, so that a denial never reveals that the object exists.
   *
   * @param decisions The decisions from {@link authorize}.
   * @param object The object's type and ID.
   * @returns A not found or forbidden error, or `undefined` when the operation is allowed.
   */
  public getError(
    decisions: ReadonlyMap<string, AclObjectDecision>,
    { type, id }: { type: string; id: string }
  ) {
    const decision = decisions.get(getOlsObjectKey(type, id));
    if (decision?.status === 'not_found') {
      return SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    }
    if (decision?.status === 'forbidden') {
      return SavedObjectsErrorHelpers.decorateForbiddenError(
        new Error(`Unable to ${decision.operation} ${type}: missing "${decision.operation}" access`)
      );
    }
  }

  /**
   * Refuses requested access and access changes that the repository cannot authorize or store. It
   * reads no object, so the answer says nothing about one.
   *
   * @param type The object type.
   * @throws A bad request error when the repository has no OLS extension, when the type has no
   *   access policy, or when OLS is disabled.
   */
  public ensureAclSupported(type: string) {
    if (!this.olsExtension) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        'Object-level security (OLS) is unavailable for this repository'
      );
    }
    if (!this.hasAccessPolicy(type)) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        `Type ${type} does not support object-level security (OLS)`
      );
    }
    if (!this.olsExtension.enabled) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        'Object-level security (OLS) is disabled'
      );
    }
  }

  /**
   * Returns the ACL to store with a new object. The OLS extension decides it: while OLS is
   * enabled, the caller becomes the owner, and the type's default general access applies unless
   * the caller requested initial access.
   *
   * @param type The object type.
   * @param id The ID the object is stored with, generated or not.
   * @param namespace The namespace of the call.
   * @param requested The initial access the caller requested, if any.
   * @returns The ACL to store, in the stored shape, or `undefined` when the object is stored without
   *   one: the type has no access policy, the repository has no OLS extension, or the extension
   *   creates no ACL.
   * @throws A bad request error when access is requested on a repository without the OLS
   *   extension, for a type without an access policy, or while OLS is disabled. The extension's
   *   error when it refuses to create the object.
   */
  public async getInitialAcl(
    type: string,
    id: string,
    namespace: string | undefined,
    requested?: InitialAccess
  ): Promise<StoredAcl | undefined> {
    if (requested) {
      // The requested access would be lost without a word, so the create is refused.
      this.ensureAclSupported(type);
    }
    if (!this.olsExtension || !this.hasAccessPolicy(type)) {
      return undefined;
    }
    const acl = await this.olsExtension.getInitialAcl({ type, id, namespace, requested });
    // Normalized here, so that every ACL in the repository has the shape that a read returns.
    return acl === undefined ? undefined : readAclFromRawSource({ acl });
  }

  /**
   * Authorizes an access change on an object the caller can view, and returns the ACL to store.
   * The OLS extension decides the change. While OLS is disabled, the change is refused before that.
   * It logs nothing about an allowed change, so the caller calls `commitAudit` once the change is
   * stored.
   *
   * @param namespace The namespace of the call.
   * @param object The object, with the raw source that its current ACL and name are read from.
   * @param change The requested change.
   * @returns The next ACL in the stored shape, its warnings, and the callback that writes the audit
   *   events of the change.
   * @throws A bad request error when the repository has no OLS extension or the type has no access
   *   policy. A general error when the object has no stored document, or when the extension returns
   *   no ACL to store. The extension's error when it refuses the change.
   */
  public async authorizeChange(
    namespace: string | undefined,
    { type, id, source }: OlsHelperObject,
    change: AclChange
  ): Promise<{ next: StoredAcl; warnings: AclWarning[]; commitAudit: OlsCommitAudit }> {
    this.ensureAclSupported(type);
    // An object without its stored document has no ACL to read. Changing it as an object without
    // an ACL would let the caller claim it, so it would fail open.
    if (!this.olsExtension || !source) {
      throw SavedObjectsErrorHelpers.decorateGeneralError(
        new Error(`No stored document for ${type}:${id}`)
      );
    }

    const { next, warnings, commitAudit } = await this.olsExtension.authorizeAclChange({
      type,
      id,
      namespace,
      name: SavedObjectsUtils.getName(this.registry.getNameAttribute(type), {
        attributes: source[type],
      }),
      current: readAclFromRawSource(source),
      change,
    });

    // Normalized here, so that every ACL in the repository has the shape that a read returns.
    const storedAcl = readAclFromRawSource({ acl: next });
    if (!storedAcl) {
      // Storing the document without an ACL would erase the object's access. That is a provider
      // bug, and writing anyway would fail open.
      throw SavedObjectsErrorHelpers.decorateGeneralError(
        new Error(`No ACL to store for the access change of ${type}:${id}`)
      );
    }
    return { next: storedAcl, warnings, commitAudit };
  }

  /**
   * Returns the concurrency control of a write that replaces or deletes a document it read first.
   *
   * The write is bound to the sequence number and primary term of that document, so that it fails
   * with a conflict when the document changed in between, in two cases:
   * - Object-level security checked the write against the document's ACL. A concurrent access
   *   change then cannot let a write through that the new ACL denies.
   * - The write stores the document again, and its type has an access policy or the document has an
   *   ACL. This applies even while OLS is disabled or the repository has no OLS extension. The write
   *   then cannot write back access that was revoked in between, or erase an ACL that was set in
   *   between. The ACL condition covers documents whose type no longer has a policy.
   *
   * When no document was found, a write of a type with an access policy creates the object, so that
   * it never replaces one created in between. A caller's version keeps today's behavior, except on a
   * type that OLS enforces: the version then names a document that nobody checked, so the write is
   * refused.
   *
   * Other writes keep today's behavior: they are bound to the caller's version, if any.
   *
   * @param params.type The object type.
   * @param params.id The object ID.
   * @param params.document The document that was read before the write, or `undefined` when none
   *   was found.
   * @param params.version The version the caller sent, if any.
   * @param params.keepsAcl Whether the write stores the document's ACL again. A delete does not.
   * @returns The version properties to send, whether the write is bound to the document, and
   *   whether it must create the object.
   * @throws A stale-write conflict when the write is bound and the caller's version is not the
   *   version of the document, or when OLS enforces the type, no document was found, and the caller
   *   sent a version. A general error when the document has no sequence number.
   */
  public getWriteVersion({
    type,
    id,
    document,
    version,
    keepsAcl,
  }: {
    type: string;
    id: string;
    document: OlsHelperReadDocument | undefined;
    version: string | undefined;
    keepsAcl: boolean;
  }): OlsWriteVersion {
    const isBound =
      !!document &&
      (this.isEnforced(type) ||
        (keepsAcl &&
          (this.hasAccessPolicy(type) || readAclFromRawSource(document._source) !== undefined)));
    if (!isBound) {
      // The sequence number and primary term in a version are easy to guess. Without a document
      // that OLS checked, a version would let the write replace an object created in between,
      // whose access nobody checked.
      if (!document && version && this.isEnforced(type)) {
        throw createStaleWriteConflictError(type, id);
      }
      return {
        versionProperties: getExpectedVersionProperties(version),
        isBound: false,
        // Elasticsearch refuses a version on a create. A version of a missing document conflicts.
        createOnly: !document && !version && this.hasAccessPolicy(type),
      };
    }

    const { _seq_no: seqNo, _primary_term: primaryTerm } = document;
    if (seqNo === undefined || primaryTerm === undefined) {
      // Without them the write would not be bound. Writing anyway would fail open.
      throw SavedObjectsErrorHelpers.decorateGeneralError(
        new Error(`Cannot bind the write of ${type}:${id} to the document it read`)
      );
    }

    // The ACL that was checked or kept comes from the document that was read. A caller's version
    // of another document would let the write replace a document that nobody checked.
    if (version) {
      const requested = decodeRequestVersion(version);
      if (requested.if_seq_no !== seqNo || requested.if_primary_term !== primaryTerm) {
        throw createStaleWriteConflictError(type, id);
      }
    }
    return {
      versionProperties: { if_seq_no: seqNo, if_primary_term: primaryTerm },
      isBound: true,
      createOnly: false,
    };
  }

  /**
   * Returns the read clause of each enforced type, for the spaces that the type is searched in.
   *
   * @param namespacesByType The spaces each type is searched in. `*` means every space.
   * @returns The clauses of the enforced types. Other types have no entry and need no clause.
   * @throws A general error when the extension returns no clause for an enforced type.
   */
  public async getReadFilters(
    namespacesByType: ReadonlyMap<string, string[]>
  ): Promise<Map<string, estypes.QueryDslQueryContainer>> {
    const enforced = new Map([...namespacesByType].filter(([type]) => this.isEnforced(type)));
    if (!this.olsExtension || enforced.size === 0) {
      return new Map();
    }

    const filters = await this.olsExtension.getReadFilters({ namespacesByType: enforced });

    // A missing clause is a provider bug. Searching without it would fail open.
    const unfiltered = [...enforced.keys()].find((type) => !filters.has(type));
    if (unfiltered) {
      throw SavedObjectsErrorHelpers.decorateGeneralError(
        new Error(`No object-level security read filter for type ${unfiltered}`)
      );
    }
    return filters;
  }
}
