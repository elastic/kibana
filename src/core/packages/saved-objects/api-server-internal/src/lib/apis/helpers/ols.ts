/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { ACL_FIELD, type AclChange, type AclObjectDecision, type InitialAccess } from '@kbn/ols';
import { readAclFromRawSource } from '@kbn/core-saved-objects-base-server-internal';
import {
  SavedObjectsErrorHelpers,
  getOlsObjectKey,
  type ISavedObjectsOlsExtension,
  type ISavedObjectTypeRegistry,
  type OlsRepositoryOperation,
  type SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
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
   * @throws A general error when the extension returns no decision for an enforced object.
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
   * Decides an operation on one object, and throws the error for a denial (PoC, roadmap X9b).
   *
   * @param operation The operation to decide.
   * @param namespace The namespace of the call.
   * @param object The object to decide.
   * @param auditScope The audit scope of the call.
   * @throws The error from {@link getError} when the operation is denied.
   */
  public async enforce(
    operation: OlsRepositoryOperation,
    namespace: string | undefined,
    object: OlsHelperObject,
    auditScope: RepositoryAuditScope
  ) {
    const decisions = await this.authorize(operation, namespace, [object], auditScope);
    const error = this.getError(decisions, object);
    if (error) {
      throw error;
    }
  }

  /**
   * Returns the ACL to store with a new object (PoC, roadmap X10). Only enforced types accept
   * requested access.
   *
   * @param type The object type.
   * @param id The object ID.
   * @param namespace The namespace the object is created in.
   * @param requested The initial access the caller requested.
   * @returns The stored ACL, or `undefined` for a type without an access policy.
   * @throws A bad request error when a type without an access policy gets requested access.
   */
  public async getInitialAcl(
    type: string,
    id: string,
    namespace: string | undefined,
    requested?: InitialAccess
  ) {
    if (!this.olsExtension || !this.registry.getAccessPolicy(type)) {
      if (requested) {
        throw SavedObjectsErrorHelpers.createBadRequestError(
          `Type ${type} does not support object-level security (OLS)`
        );
      }
      return;
    }

    // Documents always carry the stored ACL shape, the same as documents read from Elasticsearch.
    const acl = await this.olsExtension.getInitialAcl({ type, id, namespace, requested });
    return readAclFromRawSource({ [ACL_FIELD]: acl });
  }

  /**
   * Authorizes an access change on a visible object and returns the ACL to store (PoC, roadmap
   * X10). The caller calls `commitAudit` once the change is stored.
   *
   * @param namespace The namespace of the call.
   * @param object The object, with the raw source its current ACL is read from.
   * @param change The requested change.
   * @returns The next ACL, its warnings, and the callback that writes the change's audit events.
   * @throws A bad request error for a type without an access policy.
   */
  public async authorizeChange(
    namespace: string | undefined,
    { type, id, source }: OlsHelperObject,
    change: AclChange
  ) {
    if (!this.olsExtension || !this.registry.getAccessPolicy(type)) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        `Type ${type} does not support object-level security (OLS)`
      );
    }

    return await this.olsExtension.authorizeAclChange({
      type,
      id,
      namespace,
      current: readAclFromRawSource(source),
      change,
    });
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
