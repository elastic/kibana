/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { AclObjectDecision } from '@kbn/ols';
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
