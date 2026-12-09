/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { AclDecision, AclObjectDecision, InitialAccess, Principal, StoredAcl } from '@kbn/ols';
import type { KibanaRequest } from '@kbn/core-http-server';

/**
 * Parameters shared by the methods that decide one operation for objects of one type.
 *
 * @public
 */
export interface OlsObjectAccessParams {
  /** The object type. */
  type: string;
  /** The space the objects are in. */
  spaceId: string;
  /** The operation to decide, as named by the type's access policy. */
  operation: string;
  /** The objects, each with its stored ACL and its display name for audit events. */
  objects: Array<{ id: string; name?: string; acl?: StoredAcl }>;
}

/**
 * Parameters of {@link CoreScopedOlsService.getPermissions}.
 *
 * @public
 */
export interface OlsGetPermissionsParams {
  /** The object type. */
  type: string;
  /** The space the object is in. */
  spaceId: string;
  /** The object's stored ACL. */
  acl?: StoredAcl;
}

/**
 * Parameters of {@link CoreScopedOlsService.filterVisible}.
 *
 * @public
 */
export interface OlsFilterVisibleParams<T extends { id: string; acl?: StoredAcl }> {
  /** The object type. */
  type: string;
  /** The space the objects are in. */
  spaceId: string;
  /** The objects, each with its stored ACL. */
  objects: T[];
}

/**
 * Parameters of {@link CoreScopedOlsService.getReadFilter}.
 *
 * @public
 */
export interface OlsGetReadFilterParams {
  /** The object type. */
  type: string;
  /** The spaces the search covers, `*` meaning every space. */
  spaceIds: string[];
}

/**
 * Parameters of {@link CoreScopedOlsService.validateInitialAcl}.
 *
 * @public
 */
export interface OlsValidateInitialAclParams {
  /** The type of the new object. */
  type: string;
  /** The space the object is created in. */
  spaceId: string;
  /** The access the caller asks for. The type's default applies when it's left out. */
  requested?: InitialAccess;
}

/**
 * Object-level security (OLS) for code outside the Saved Objects repository, such as connector
 * execution. Access policies come from the Saved Objects types that declare one. Exposed as
 * `core.security.authz.ols`, which is `null` when OLS is disabled in configuration.
 *
 * Reads through a scoped Saved Objects client already apply OLS, so a caller never applies it again
 * to what such a read returns. Use this service for decisions the repository doesn't make, such as
 * running a connector, and for objects of a type with an access policy that the caller reads in
 * another way: through the internal repository or an unscoped client, as encrypted saved objects
 * decrypted as the internal user, or with a direct query on a Kibana index.
 *
 * @public
 */
export interface CoreOlsService {
  /**
   * Returns the service scoped to a request. Within one request, the principal is resolved at most
   * once, and recovery authority is checked at most once for each type and space.
   *
   * @param request The request to scope the service to.
   * @returns The scoped service.
   */
  asScoped(request: KibanaRequest): CoreScopedOlsService;
}

/**
 * Object-level security (OLS) for one request. The methods throw only the `@kbn/ols` errors,
 * `ObjectAccessError` and `AclChangeError`. The caller knows its storage and its HTTP layer, so it
 * turns them into a 404, a 403, or a 400.
 *
 * @public
 */
export interface CoreScopedOlsService {
  /**
   * Whether OLS is enforced for this request, as `ISavedObjectsOlsExtension.enabled` is for the
   * Saved Objects repository. Only the security provider sets it to `false`, from state it trusts:
   * security is disabled in Elasticsearch, so there are no users. Then every object is allowed,
   * there is no read filter and no principal, and requested initial access is refused.
   *
   * A service that cannot enforce OLS for the request, for example because Kibana has no license
   * from Elasticsearch yet, is not a disabled service: it fails closed and reports `true`.
   */
  readonly enabled: boolean;

  /**
   * Returns the principal the request acts as. Resolved at most once per request.
   *
   * @returns The principal, or `undefined` when the request acts as nobody that can own or receive
   *   access.
   * @throws When the principal lookup itself fails.
   */
  getPrincipal(): Promise<Principal | undefined>;

  /**
   * Builds the full decision for one object, from both the request's feature privileges for each
   * operation of the type's policy and the object's ACL. Use it to show what the caller can do
   * with an object, or to decide an access change. To decide one operation that the caller has
   * already authorized for the type, use {@link CoreScopedOlsService.authorizeObjectAccess}
   * instead: it skips the privilege request when general access already allows the operation.
   *
   * @param params See {@link OlsGetPermissionsParams}.
   * @returns The decision for the object.
   * @throws {AclChangeError} `bad_request` when the type has no access policy.
   */
  getPermissions(params: OlsGetPermissionsParams): Promise<AclDecision>;

  /**
   * Decides one operation for objects of one type, from their ACLs only. Feature privileges are
   * not checked here: the caller must have authorized the operation for the type already. Objects
   * whose general access permits the operation need no lookup. Objects of a type without an access
   * policy are allowed.
   *
   * @param params See {@link OlsObjectAccessParams}.
   * @returns The decision for each object, keyed by object ID. A refusal is a decision, not an
   *   error.
   */
  authorizeObjectAccess(params: OlsObjectAccessParams): Promise<Map<string, AclObjectDecision>>;

  /**
   * Decides one operation for objects of one type, as
   * {@link CoreScopedOlsService.authorizeObjectAccess} does, and throws on the first object the
   * caller can't use. Feature privileges are not checked here.
   *
   * @param params See {@link OlsObjectAccessParams}.
   * @throws {ObjectAccessError} `not_found` when the caller can't view an object, so that it looks
   *   missing, and `forbidden` when the caller can view it but can't perform the operation.
   */
  ensureObjectAccess(params: OlsObjectAccessParams): Promise<void>;

  /**
   * Returns the objects the caller can view, in input order, for a list. Use it only for objects
   * read outside a scoped Saved Objects client, see {@link CoreOlsService}: a scoped read has
   * already left out the objects the caller can't view.
   *
   * @param params See {@link OlsFilterVisibleParams}.
   * @returns The objects the caller can view. A hidden object is left out, not an error.
   */
  filterVisible<T extends { id: string; acl?: StoredAcl }>(
    params: OlsFilterVisibleParams<T>
  ): Promise<T[]>;

  /**
   * Returns the clause that keeps the objects of a type the request can view in the given spaces.
   * Use it only for a query that doesn't go through a scoped Saved Objects client, such as a direct
   * query on a Kibana index, see {@link CoreOlsService}: a scoped search already applies it.
   *
   * @param params See {@link OlsGetReadFilterParams}.
   * @returns The clause, or `undefined` when nothing needs to be filtered.
   */
  getReadFilter(
    params: OlsGetReadFilterParams
  ): Promise<estypes.QueryDslQueryContainer | undefined>;

  /**
   * Checks requested initial access before creation side effects run. It stores and audits
   * nothing, so it needs no object ID.
   *
   * @param params See {@link OlsValidateInitialAclParams}.
   * @throws {AclChangeError} `bad_request` when the type has no access policy, or when the requested
   *   access is not allowed.
   */
  validateInitialAcl(params: OlsValidateInitialAclParams): Promise<void>;
}
