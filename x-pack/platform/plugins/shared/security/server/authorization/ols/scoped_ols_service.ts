/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import type { KibanaRequest, SavedObjectsAuditScope } from '@kbn/core/server';
import {
  type CoreScopedOlsService,
  HTTPAuthorizationHeader,
  type OlsFilterVisibleParams,
  type OlsGetPermissionsParams,
  type OlsGetReadFilterParams,
  type OlsObjectAccessParams,
  type OlsValidateInitialAclParams,
} from '@kbn/core-security-server';
import { ALL_SPACES_ID, DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import {
  type AccessOperation,
  type AccessPolicy,
  type Acl,
  type AclChange,
  AclChangeError,
  type AclDecision,
  type AclObjectDecision,
  type AclWarning,
  buildAclReadFilter,
  type EntryAccess,
  evaluateAcl,
  generalAccessPermits,
  getOperationsAtAccess,
  type InitialAccess,
  isReservedOperation,
  ObjectAccessError,
  prepareAclChange,
  prepareInitialAcl,
  type Principal,
  RESERVED_OPERATIONS,
  type StoredAcl,
  toObjectDecision,
} from '@kbn/ols';
import type { AuditEvent, AuditLogger } from '@kbn/security-plugin-types-server';

import { olsAuditEvent, type OlsAuditEventParams } from './audit';
import type { OlsServiceStartParams } from './ols_service';
import { resolvePrincipal } from './principal';
import { validateRecipients } from './recipients';
import { getRecoveryAction } from './recovery';
import type { RequestState } from './request_state';
import type { SecurityLicense } from '../../../common';

/**
 * Parameters of {@link ScopedOlsService.prepareInitialAcl}.
 */
export interface OlsPrepareInitialAclParams extends OlsValidateInitialAclParams {
  /**
   * The ID the new object is stored with, for the audit event. Every caller that stores the object
   * knows it, generated or not, before it asks for the ACL.
   */
  id: string;
}

/**
 * Parameters of {@link ScopedOlsService.authorizeChange}.
 */
export interface OlsAuthorizeChangeParams {
  /** The object type. */
  type: string;
  /** The object ID. */
  id: string;
  /** The object's display name, for audit events. */
  name?: string;
  /** The space the object is in. */
  spaceId: string;
  /** The object's stored ACL. */
  acl?: StoredAcl;
  /** The change the caller asks for. */
  change: AclChange;
}

/**
 * An authorized access change, ready to store.
 */
export interface OlsAuthorizedChange {
  /** The complete ACL to store. */
  next: Acl;
  /** Grants the recipients can't fully use yet. */
  warnings: AclWarning[];
  /**
   * Audit events for the change. The caller logs them once the change is stored, so that a failed
   * write leaves no event for a change that never happened.
   */
  auditEvents: AuditEvent[];
}

/**
 * Whether a license says that security is disabled in Elasticsearch. Then there are no users and no
 * feature privileges, so OLS is disabled for every request. Without a license, Kibana can't tell
 * yet, so it returns `false`.
 *
 * @param license The Security license.
 * @returns `true` when a license is available and security is disabled in Elasticsearch.
 */
export const isSecurityDisabledInElasticsearch = (license: SecurityLicense): boolean =>
  license.isLicenseAvailable() && !license.isEnabled();

/**
 * Returns the decision for an object while OLS is disabled: the stored ACL is ignored, so the
 * caller gets every operation the type defines, whatever access it needs, and no access management.
 *
 * @param policy The access policy of the object's type.
 * @param acl The object's stored ACL, for its state only.
 * @returns The decision, before feature privileges apply.
 */
const getDecisionWithoutOls = (policy: AccessPolicy, acl: StoredAcl | undefined): AclDecision => ({
  state: evaluateAcl({ policy, acl }).state,
  access: 'edit',
  isOwner: false,
  restricted: false,
  operations: new Set(Object.keys(policy.operations)),
  operationsViaRecovery: new Set(),
});

/**
 * How an object-level security (OLS) check writes its audit events.
 */
export interface OlsAuditOptions {
  /**
   * The audit scope of the Saved Objects repository call that the check is part of. When it is
   * set, each event is held in the scope and written when the repository commits it, after the
   * events of the security extension. Otherwise each event is written at once.
   */
  auditScope?: SavedObjectsAuditScope;
}

/**
 * Object-level security (OLS) for one request, as code in the Security plugin uses it. Core gives
 * other plugins only the {@link CoreScopedOlsService} part of it.
 */
export interface ScopedOlsServiceContract extends CoreScopedOlsService {
  /** @returns `true` when OLS is enforced. */
  isEnabled(): boolean;
  /**
   * See {@link ScopedOlsService.authorizeObjectAccess}. Code in the Security plugin can also hold
   * the audit events in the audit scope of a Saved Objects repository call.
   */
  authorizeObjectAccess(
    params: OlsObjectAccessParams,
    options?: OlsAuditOptions
  ): Promise<Map<string, AclObjectDecision>>;
  /** See {@link ScopedOlsService.prepareInitialAcl}. */
  prepareInitialAcl(params: OlsPrepareInitialAclParams): Promise<Acl | undefined>;
  /** See {@link ScopedOlsService.authorizeChange}. */
  authorizeChange(params: OlsAuthorizeChangeParams): Promise<OlsAuthorizedChange>;
  /** See {@link ScopedOlsService.getPolicy}. */
  getPolicy(type: string): AccessPolicy | undefined;
  /** See {@link ScopedOlsService.getAccessPrivilegeActions}. */
  getAccessPrivilegeActions(policy: AccessPolicy, access: EntryAccess): string[];
  /** See {@link ScopedOlsService.getOperationPrivilegeActions}. */
  getOperationPrivilegeActions(policy: AccessPolicy, names: string[]): string[];
}

/**
 * Object-level security for one request.
 */
export class ScopedOlsService implements ScopedOlsServiceContract {
  private readonly auditLogger: AuditLogger;

  constructor(
    private readonly params: OlsServiceStartParams,
    private readonly request: KibanaRequest,
    private readonly state: RequestState
  ) {
    this.auditLogger = params.audit.asScoped(request);
  }

  /**
   * @returns `true` when OLS is enforced: it is enabled in configuration, and no license says that
   *   security is disabled in Elasticsearch.
   */
  public isEnabled(): boolean {
    return this.params.enabled && !isSecurityDisabledInElasticsearch(this.params.license);
  }

  /** See {@link CoreScopedOlsService.enabled}. */
  public get enabled(): boolean {
    return this.isEnabled();
  }

  /**
   * Returns the principal the request acts as. Resolved at most once per request.
   *
   * @returns The principal, or `undefined` when the request acts as nobody that can own or receive
   *   access, or OLS is disabled.
   * @throws When the principal lookup itself fails.
   */
  public async getPrincipal(): Promise<Principal | undefined> {
    if (!this.isEnabled()) {
      return;
    }

    if (!this.state.principal) {
      this.state.principal = resolvePrincipal({
        request: this.request,
        getAuthenticatedPrincipal: this.params.getAuthenticatedPrincipal,
        getApiKeyProfileId: (request) => this.params.userProfiles.getApiKeyProfileId(request),
        getCurrentProfileId: (request) => this.params.userProfiles.getCurrentProfileId({ request }),
        hasSession: this.params.hasSession,
        logger: this.params.logger,
      });
    }

    return await this.state.principal;
  }

  /**
   * Stores a recovery answer that a privilege check already has, so that no second privilege
   * request is needed. Every request-scoped privilege check primes it, see
   * `checkPrivilegesFactory`.
   *
   * @param type The object type.
   * @param spaceIds The spaces the answer is for. `*` means the check ran globally.
   * @param granted Whether the request holds recovery authority.
   */
  public primeRecovery(type: string, spaceIds: string[], granted: boolean): void {
    for (const spaceId of spaceIds) {
      this.state.recovery.set(getRecoveryKey(type, spaceId), Promise.resolve(granted));
      // Without Spaces, a check that ran globally is the answer for the default space, which is
      // the space every object is in and the one OLS asks about.
      if (spaceId === ALL_SPACES_ID && !this.params.spacesEnabled) {
        this.state.recovery.set(getRecoveryKey(type, DEFAULT_SPACE_ID), Promise.resolve(granted));
      }
    }
  }

  /**
   * Builds the full decision for one object, from both the request's feature privileges for each
   * operation of the type's policy and the object's ACL. Use it to show what the caller can do
   * with an object, or to decide an access change. One privilege request answers both feature
   * privileges and recovery. To decide one operation that the caller has already authorized for
   * the type, use {@link authorizeObjectAccess} instead: it skips that request when general access
   * already allows the operation.
   *
   * While OLS is disabled, the stored ACL is ignored: the caller gets every ordinary operation its
   * feature privileges allow, and no access management. While security is disabled in
   * Elasticsearch, there are no feature privileges to check either, so the caller gets every
   * ordinary operation.
   *
   * @param params See {@link OlsGetPermissionsParams}.
   * @returns The decision for the object.
   * @throws {AclChangeError} `bad_request` when the type has no access policy.
   */
  public async getPermissions({
    type,
    spaceId,
    acl,
  }: OlsGetPermissionsParams): Promise<AclDecision> {
    const policy = this.requirePolicy(type);
    // Without security in Elasticsearch, a privilege check fails, and there is nothing to check.
    if (isSecurityDisabledInElasticsearch(this.params.license)) {
      return getDecisionWithoutOls(policy, acl);
    }

    const enabled = this.isEnabled();
    const authzActions = this.params.authz.actions;
    const recoveryAction = getRecoveryAction(authzActions, type);
    const operationActions = new Map(
      Object.entries(policy.operations).map(([name, operation]) => [
        name,
        this.getPrivilegeActions(operation),
      ])
    );

    // The login action is what lets a role use Kibana in a space at all. Without it, nothing
    // counts, neither an operation nor recovery, as in every other Kibana privilege check. A request
    // without credentials holds no privileges, so it makes no privilege request.
    const kibanaPrivileges = this.hasNoCredentials()
      ? []
      : (
          await this.params.authz.checkPrivilegesWithRequest(this.request).atSpace(spaceId, {
            kibana: [
              ...new Set([
                ...[...operationActions.values()].flat(),
                ...(enabled ? [recoveryAction] : []),
                authzActions.login,
              ]),
            ],
          })
        ).privileges.kibana;
    const granted = new Set(
      kibanaPrivileges.filter(({ authorized }) => authorized).map(({ privilege }) => privilege)
    );
    const canAccessSpace = granted.has(authzActions.login);

    let decision: AclDecision;
    if (enabled) {
      const recovery = canAccessSpace && granted.has(recoveryAction);
      this.primeRecovery(type, [spaceId], recovery);
      decision = evaluateAcl({ policy, acl, principal: await this.getPrincipal(), recovery });
    } else {
      decision = getDecisionWithoutOls(policy, acl);
    }

    // Object-level grants never exceed feature privileges. Access management and transfer need the
    // privileges of the type's `edit` operation.
    const isAllowedByFeature = (operation: string) => {
      const actions = (RESERVED_OPERATIONS as readonly string[]).includes(operation)
        ? operationActions.get('edit')
        : operationActions.get(operation);
      return canAccessSpace && !!actions && actions.every((action) => granted.has(action));
    };
    return {
      ...decision,
      operations: new Set([...decision.operations].filter(isAllowedByFeature)),
      operationsViaRecovery: new Set(
        [...decision.operationsViaRecovery].filter(isAllowedByFeature)
      ),
    };
  }

  /**
   * Decides one operation for objects of one type, from their ACLs only. Feature privileges are
   * not checked here: the caller must have authorized the operation for the type already, as the
   * Saved Objects security extension does. Objects whose general access permits the operation need
   * no lookup. Denials, and access that relied on a grant or on recovery, are audited.
   *
   * @param params See {@link OlsObjectAccessParams}.
   * @param options See {@link OlsAuditOptions}.
   * @returns The decision for each object, keyed by object ID.
   */
  public async authorizeObjectAccess(
    { type, spaceId, operation, objects }: OlsObjectAccessParams,
    { auditScope }: OlsAuditOptions = {}
  ): Promise<Map<string, AclObjectDecision>> {
    const policy = this.getPolicy(type);
    const decisions = new Map<string, AclObjectDecision>(
      objects.map(({ id }) => [id, { status: 'allowed' }])
    );

    // Objects whose general access permits the operation cost nothing: no principal lookup, no
    // privilege request, and no audit event, exactly as before object-level security.
    const objectsToCheck =
      policy && this.isEnabled()
        ? objects.filter(({ acl }) => !generalAccessPermits(policy, acl, operation))
        : [];
    if (!policy || objectsToCheck.length === 0) {
      return decisions;
    }

    const principal = await this.getPrincipal();
    // Viewing comes with every access, so only an operation that needs more is audited.
    const needsMoreThanView =
      operation in policy.operations && !getOperationsAtAccess(policy, 'view').has(operation);
    for (const { id, name, acl } of objectsToCheck) {
      this.reportInvalidAcl(type, id, acl);

      let decision = evaluateAcl({ policy, acl, principal });
      if (decision.operations.has(operation)) {
        // Access that relied on ownership or a named grant, rather than on general access.
        if (needsMoreThanView) {
          this.audit(
            { action: 'ols_access', type, id, name, spaceId, operation, principal },
            auditScope
          );
        }
        continue;
      }

      // Recovery decides between allowing a view, reporting a forbidden operation on an object the
      // caller can see, and masking the object as missing. It is checked only on this path.
      if (await this.hasRecovery(type, spaceId)) {
        decision = evaluateAcl({ policy, acl, principal, recovery: true });
      }

      const objectDecision = toObjectDecision(decision, operation);
      decisions.set(id, objectDecision);
      this.audit(
        {
          action: objectDecision.status === 'allowed' ? 'ols_admin_override' : 'ols_denied',
          type,
          id,
          name,
          spaceId,
          operation,
          principal,
        },
        auditScope
      );
    }

    return decisions;
  }

  /**
   * Decides one operation for objects of one type, as {@link authorizeObjectAccess} does, and
   * throws on the first object the caller can't use. Feature privileges are not checked here.
   *
   * @param params See {@link OlsObjectAccessParams}.
   * @throws {ObjectAccessError} `not_found` when the caller can't view an object, so that it looks
   *   missing, and `forbidden` when the caller can view it but can't perform the operation.
   */
  public async ensureObjectAccess(params: OlsObjectAccessParams): Promise<void> {
    const decisions = await this.authorizeObjectAccess(params);
    for (const { id } of params.objects) {
      const status = decisions.get(id)?.status;
      if (status === 'not_found' || status === 'forbidden') {
        throw new ObjectAccessError(status, params.type, id, params.operation);
      }
    }
  }

  /**
   * Returns the objects the caller can view, in input order, for a list. Hidden objects are left
   * out without an event each, as a search leaves them out. A recovery override is audited once
   * for the list, and only when a restricted object makes it matter.
   *
   * @param params See {@link OlsFilterVisibleParams}.
   * @returns The objects the caller can view.
   */
  public async filterVisible<T extends { id: string; acl?: StoredAcl }>({
    type,
    spaceId,
    objects,
  }: OlsFilterVisibleParams<T>): Promise<T[]> {
    const policy = this.getPolicy(type);
    const restricted =
      policy && this.isEnabled()
        ? objects.filter(({ acl }) => !generalAccessPermits(policy, acl, 'view'))
        : [];
    if (!policy || restricted.length === 0) {
      return objects;
    }

    const principal = await this.getPrincipal();
    const recovery = await this.hasRecovery(type, spaceId);

    const hiddenIds = new Set<string>();
    let visibleViaRecovery = false;
    for (const { id, acl } of restricted) {
      this.reportInvalidAcl(type, id, acl);
      const { operations, operationsViaRecovery } = evaluateAcl({
        policy,
        acl,
        principal,
        recovery,
      });

      if (!operations.has('view')) {
        hiddenIds.add(id);
      } else if (operationsViaRecovery.has('view')) {
        visibleViaRecovery = true;
      }
    }

    // Recovery is audited only when it shows an object that the caller couldn't view otherwise.
    if (visibleViaRecovery) {
      this.audit({ action: 'ols_admin_override', type, spaceId, operation: 'find', principal });
    }

    return objects.filter(({ id }) => !hiddenIds.has(id));
  }

  /**
   * Returns the clause that keeps the objects of a type the request can view in the given spaces.
   *
   * @param params See {@link OlsGetReadFilterParams}.
   * @returns The clause, or `undefined` when nothing needs to be filtered.
   */
  public async getReadFilter({
    type,
    spaceIds,
  }: OlsGetReadFilterParams): Promise<estypes.QueryDslQueryContainer | undefined> {
    const policy = this.getPolicy(type);
    if (!policy || !this.isEnabled()) {
      return;
    }

    // A fake request always needs its principal, for the filter or for its audit event, so its
    // lookup runs alongside the recovery check. Any other request looks the principal up only for
    // spaces without recovery, so a search that recovery covers completely makes no such lookup.
    this.checkRecoveryAtSpaces(type, spaceIds);
    const [recovery, fakeRequestPrincipal] = await Promise.all([
      Promise.all(spaceIds.map((spaceId) => this.hasRecovery(type, spaceId))),
      this.request.isFakeRequest ? this.getPrincipal() : undefined,
    ]);
    const recoverySpaces = spaceIds.filter((_, index) => recovery[index]);
    const ordinarySpaces = spaceIds.filter((_, index) => !recovery[index]);
    const principal =
      this.request.isFakeRequest || ordinarySpaces.length === 0
        ? fakeRequestPrincipal
        : await this.getPrincipal();
    for (const spaceId of recoverySpaces) {
      this.audit({ action: 'ols_admin_override', type, spaceId, operation: 'find', principal });
    }

    return buildAclReadFilter({
      policy,
      principal,
      access: 'view',
      recoverySpaces,
      ordinarySpaces,
    });
  }

  /**
   * Returns the ACL to store with a new object and audits it as `ols_create`. The caller becomes
   * the owner, with the requested or default access. Recipients are checked once per request, so a
   * call after {@link validateInitialAcl} makes no lookups.
   *
   * @param params See {@link OlsPrepareInitialAclParams}.
   * @returns The ACL to store, or `undefined` when the object is created without one.
   * @throws {AclChangeError} `bad_request` when the type has no access policy, or when the requested
   *   access is not allowed.
   */
  public async prepareInitialAcl({
    type,
    spaceId,
    requested,
    id,
  }: OlsPrepareInitialAclParams): Promise<Acl | undefined> {
    const principal = await this.getPrincipal();
    const prepared = await this.prepareAndCheckInitialAcl(type, principal, requested);
    if (!prepared) {
      return;
    }

    this.audit({
      action: 'ols_create',
      type,
      id,
      spaceId,
      operation: 'create',
      principal,
      details: describeAccess(undefined, prepared.next),
    });
    return prepared.next;
  }

  /**
   * Checks requested initial access before creation side effects run, with the same rules as
   * {@link prepareInitialAcl}. It stores and audits nothing, so it needs no object ID.
   *
   * @param params See {@link OlsValidateInitialAclParams}.
   * @throws {AclChangeError} `bad_request` when the type has no access policy, or when the requested
   *   access is not allowed.
   */
  public async validateInitialAcl({ type, requested }: OlsValidateInitialAclParams): Promise<void> {
    const principal = await this.getPrincipal();
    await this.prepareAndCheckInitialAcl(type, principal, requested);
  }

  /**
   * Authorizes an access change and returns the ACL to store, with warnings about recipients
   * whose feature privileges limit their grant and the audit events to log once it is stored. A
   * refused change is audited here as `ols_denied`.
   *
   * @param params See {@link OlsAuthorizeChangeParams}.
   * @returns See {@link OlsAuthorizedChange}.
   * @throws {AclChangeError} When the change is not allowed, OLS is disabled, or the type has no
   *   access policy.
   */
  public async authorizeChange({
    type,
    id,
    name,
    spaceId,
    acl,
    change,
  }: OlsAuthorizeChangeParams): Promise<OlsAuthorizedChange> {
    const policy = this.requirePolicy(type);
    if (!this.isEnabled()) {
      throw new AclChangeError('bad_request', 'Object-level security (OLS) is disabled.');
    }

    const operation = change.kind === 'replace' ? 'manage_access' : change.kind;
    const decision = await this.getPermissions({ type, spaceId, acl });
    const principal = await this.getPrincipal();

    let next: Acl;
    try {
      let principalsToCheck: Principal[];
      ({ next, principalsToCheck } = prepareAclChange({
        policy,
        current: acl,
        decision,
        principal,
        change,
        enabled: true,
        now: new Date().toISOString(),
      }));
      await this.validateRecipients(principalsToCheck);
    } catch (error) {
      // A refusal is audited even though nothing is stored. That includes a caller who can't view
      // the object and so gets the same answer as for a missing one.
      if (
        error instanceof AclChangeError &&
        (error.code === 'forbidden' || error.code === 'not_found')
      ) {
        this.audit({ action: 'ols_denied', type, id, name, spaceId, operation, principal });
      }
      throw error;
    }

    const auditEvents = [
      this.createAuditEvent(
        change.kind === 'replace'
          ? {
              action: 'ols_update',
              type,
              id,
              name,
              spaceId,
              operation,
              principal,
              details: describeAccess(acl, next),
            }
          : {
              action: 'ols_transfer',
              type,
              id,
              name,
              spaceId,
              operation,
              principal,
              // A claim can also set general access, so it records both, not only the owner.
              details: `(owner: ${describeStoredPrincipal(acl?.owner)} -> ${describePrincipal(
                next.owner
              )})${change.kind === 'claim' ? ` ${describeAccess(acl, next)}` : ''}`,
            }
      ),
    ];
    const viaRecovery = decision.operationsViaRecovery.has(
      change.kind === 'replace' ? 'manage_access' : 'transfer'
    );
    if (viaRecovery && change.kind !== 'claim') {
      auditEvents.push(
        this.createAuditEvent({
          action: 'ols_admin_override',
          type,
          id,
          name,
          spaceId,
          operation,
          principal,
        })
      );
    }

    return {
      next,
      warnings: await this.getRecipientWarnings(policy, spaceId, next, change),
      auditEvents,
    };
  }

  /**
   * Returns the access policy of a type.
   *
   * @param type The object type.
   * @returns The access policy, or `undefined` when the type has none.
   */
  public getPolicy(type: string): AccessPolicy | undefined {
    return this.params.policies.getAccessPolicy(type);
  }

  /**
   * Returns the privilege actions that every operation an access permits needs. The access doesn't
   * have to be one the type lets entries grant.
   *
   * @param policy The access policy of the type.
   * @param access The access whose operations to collect.
   * @returns Each privilege action one time.
   */
  public getAccessPrivilegeActions(policy: AccessPolicy, access: EntryAccess): string[] {
    // A reserved operation, such as `manage_access` for `manage`, belongs to the platform, so no
    // policy defines it. It needs the privileges of the `edit` operation, which `manage` already
    // collects. The other names are own operations of the policy.
    return this.getOperationPrivilegeActions(
      policy,
      [...getOperationsAtAccess(policy, access)].filter((name) => !isReservedOperation(name))
    );
  }

  /**
   * Returns the privilege actions that the named operations need. A caller check uses it for the
   * operation that it gates, as {@link getPermissions} does, because an access can permit other
   * operations with privileges that the caller doesn't need.
   *
   * @param policy The access policy of the type.
   * @param names The names of the operations.
   * @returns Each privilege action one time. The list is empty when the operations need no feature
   *   privileges.
   * @throws When the policy doesn't define one of the operations as its own property, so that a
   *   caller check fails closed rather than skip the operation.
   */
  public getOperationPrivilegeActions(policy: AccessPolicy, names: string[]): string[] {
    return [
      ...new Set(
        names.flatMap((name) => {
          // Only own properties, so that a name such as `toString` or an inherited operation finds
          // no operation.
          if (!Object.hasOwn(policy.operations, name)) {
            throw new Error(`Operation "${name}" is not defined by the access policy.`);
          }
          return this.getPrivilegeActions(policy.operations[name]);
        })
      ),
    ];
  }

  private async prepareAndCheckInitialAcl(
    type: string,
    principal: Principal | undefined,
    requested: InitialAccess | undefined
  ) {
    const prepared = prepareInitialAcl({
      policy: this.requirePolicy(type),
      principal,
      requested,
      enabled: this.isEnabled(),
      now: new Date().toISOString(),
    });
    if (prepared) {
      await this.validateRecipients(prepared.principalsToCheck);
    }
    return prepared;
  }

  private validateRecipients(principals: Principal[]) {
    return validateRecipients(this.state.recipients, this.params, principals);
  }

  /**
   * Returns a warning for each user whose feature privileges do not allow the access they get: an
   * entry's operations at its access, and the `view` and `edit` operations that a new owner needs
   * to manage access. The access is stored anyway: it applies as soon as the user gets the privileges.
   */
  private async getRecipientWarnings(
    policy: AccessPolicy,
    spaceId: string,
    acl: Acl,
    change: AclChange
  ): Promise<AclWarning[]> {
    const usersByAccess = new Map<EntryAccess, Set<string>>();
    for (const { type, id, access } of acl.entries) {
      if (type === 'user') {
        usersByAccess.set(access, (usersByAccess.get(access) ?? new Set()).add(id));
      }
    }

    const warnings: AclWarning[] = [];
    for (const [access, userIds] of usersByAccess) {
      for (const id of await this.findUsersWithoutPrivileges(
        userIds,
        spaceId,
        this.getAccessPrivilegeActions(policy, access)
      )) {
        warnings.push({
          target: 'entry',
          principal: { type: 'user', id },
          access,
          reason: 'missing_feature_privileges',
        });
      }
    }

    // A transfer drops the former owner, so a new owner who can't view and edit the object leaves
    // nobody but a recovery administrator able to manage it. Access changes check `view` first.
    if (change.kind === 'transfer' && acl.owner.type === 'user') {
      const [ownerId] = await this.findUsersWithoutPrivileges(new Set([acl.owner.id]), spaceId, [
        ...new Set([
          ...this.getPrivilegeActions(policy.operations.view),
          ...this.getPrivilegeActions(policy.operations.edit),
        ]),
      ]);
      if (ownerId) {
        warnings.push({
          target: 'owner',
          principal: { type: 'user', id: ownerId },
          reason: 'missing_feature_privileges',
        });
      }
    }
    return warnings;
  }

  private async findUsersWithoutPrivileges(
    userIds: Set<string>,
    spaceId: string,
    kibana: string[]
  ): Promise<string[]> {
    const { hasPrivilegeUids } = await this.params.authz
      .checkUserProfilesPrivileges(userIds)
      .atSpace(spaceId, { kibana });
    const allowed = new Set(hasPrivilegeUids);
    return [...userIds].filter((id) => !allowed.has(id));
  }

  /**
   * Checks recovery in one privilege request for the spaces that have no answer yet, so a search
   * across several spaces costs one request rather than one per space. A space needs the same
   * privileges as for {@link hasRecovery}: the recovery action and the login action.
   */
  private checkRecoveryAtSpaces(type: string, spaceIds: string[]) {
    if (this.hasNoCredentials()) {
      return;
    }

    const unchecked = [...new Set(spaceIds)].filter(
      (spaceId) =>
        spaceId !== ALL_SPACES_ID && !this.state.recovery.has(getRecoveryKey(type, spaceId))
    );
    if (unchecked.length < 2) {
      return;
    }

    const { actions } = this.params.authz;
    const required = [getRecoveryAction(actions, type), actions.login];
    const response = this.params.authz
      .checkPrivilegesWithRequest(this.request)
      .atSpaces(unchecked, { kibana: required });
    for (const spaceId of unchecked) {
      this.state.recovery.set(
        getRecoveryKey(type, spaceId),
        response.then(({ privileges }) =>
          required.every((privilege) =>
            privileges.kibana.some(
              (entry) =>
                entry.resource === spaceId && entry.privilege === privilege && entry.authorized
            )
          )
        )
      );
    }
  }

  /**
   * Tells whether the request carries no credentials that Kibana authenticated: a fake request
   * without an `Authorization` header, such as the one a plugin builds for a public route or for
   * incoming events, or a real request that Kibana did not authenticate, such as one to a route
   * without authentication. Such a request holds no privileges, recovery included. A privilege
   * check would fail for a fake request, and for a real one it would use credentials that
   * principal resolution ignores.
   *
   * @returns Whether the request carries no credentials that Kibana authenticated.
   */
  private hasNoCredentials() {
    return this.request.isFakeRequest
      ? !HTTPAuthorizationHeader.parseFromRequest(this.request)
      : this.request.auth.isAuthenticated === false;
  }

  private async hasRecovery(type: string, spaceId: string) {
    const key = getRecoveryKey(type, spaceId);
    let recovery = this.state.recovery.get(key);
    if (!recovery && this.hasNoCredentials()) {
      recovery = Promise.resolve(false);
      this.state.recovery.set(key, recovery);
    }
    if (!recovery) {
      const checkPrivileges = this.params.authz.checkPrivilegesWithRequest(this.request);
      const payload = { kibana: [getRecoveryAction(this.params.authz.actions, type)] };
      recovery = (
        spaceId === ALL_SPACES_ID
          ? checkPrivileges.globally(payload)
          : checkPrivileges.atSpace(spaceId, payload)
      ).then(({ hasAllRequested }) => hasAllRequested);
      this.state.recovery.set(key, recovery);
    }
    return await recovery;
  }

  private getPrivilegeActions({ privileges }: AccessOperation) {
    const { actions } = this.params.authz;
    return [
      ...(privileges.savedObject ?? []).map(({ type, operation }) =>
        actions.savedObject.get(type, operation)
      ),
      ...(privileges.api ?? []).map((api) => actions.api.get(api)),
    ];
  }

  private requirePolicy(type: string) {
    const policy = this.getPolicy(type);
    if (!policy) {
      throw new AclChangeError(
        'bad_request',
        `Type ${type} does not support object-level security (OLS).`
      );
    }
    return policy;
  }

  /**
   * Logs a damaged ACL once per request and object. It is an operational warning, not an audit
   * event: the object is still protected.
   */
  private reportInvalidAcl(type: string, id: string, acl?: StoredAcl) {
    const key = `${type}:${id}`;
    if (acl && evaluateAcl({ policy: this.requirePolicy(type), acl }).state === 'invalid') {
      if (!this.state.reportedInvalidAcls.has(key)) {
        this.state.reportedInvalidAcls.add(key);
        this.params.logger.warn(`Invalid ACL on ${key}`);
      }
    }
  }

  /**
   * Creates an audit event. The principal is set only for requests that have no authenticated
   * user, such as background tasks. The object's name is set only when the audit configuration
   * includes saved object names, as for the Saved Objects audit events.
   */
  private createAuditEvent({ principal, name, ...params }: OlsAuditEventParams) {
    return olsAuditEvent({
      ...params,
      name: this.auditLogger.includeSavedObjectNames ? name : undefined,
      principal: this.request.isFakeRequest ? principal : undefined,
    });
  }

  /**
   * Writes an audit event once per request, action, object, and operation.
   *
   * @param params The event.
   * @param auditScope When set, the event is held in this audit scope and written when the
   *   repository commits it.
   */
  private audit(params: OlsAuditEventParams, auditScope?: SavedObjectsAuditScope) {
    // A list event names a space and no object, so the key marks which one it names: an object
    // whose ID equals a space ID then never shares a key with a list event.
    const target = params.id !== undefined ? `object:${params.id}` : `space:${params.spaceId}`;
    const key = `${params.action}:${params.type}:${target}:${params.operation}`;
    if (this.state.auditedEvents.has(key)) {
      return;
    }

    this.state.auditedEvents.add(key);
    const event = this.createAuditEvent(params);
    if (auditScope) {
      // OLS events form their own stream, so the outcome of the call does not change them.
      auditScope.defer(() => this.auditLogger.log(event));
    } else {
      this.auditLogger.log(event);
    }
  }
}

const getRecoveryKey = (type: string, spaceId: string) => `${type}:${spaceId}`;

const describePrincipal = ({ type, id }: Principal) => `${type}:${id}`;

const describeStoredPrincipal = (owner?: StoredAcl['owner']) =>
  owner && owner.id.length > 0 ? `${owner.type.join('|')}:${owner.id.join('|')}` : 'none';

/**
 * Summarizes access for audit: general access and named entries, before and after.
 */
const describeAccess = (before: StoredAcl | undefined, after: Acl) => {
  const entries = (acl: Acl['entries']) =>
    acl.map(({ type, id, access }) => `${type}:${id}=${access}`).join(',') || 'none';
  const beforeEntries = before
    ? before.entries
        .map((entry) => `${entry.type.join('|')}:${entry.id.join('|')}=${entry.access.join('|')}`)
        .join(',') || 'none'
    : 'none';
  return (
    `(general access: ${before?.general.access.join('|') || 'default'} -> ${
      after.general.access
    }; ` + `entries: ${beforeEntries} -> ${entries(after.entries)})`
  );
};
