/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import {
  buildEntityReadAccessQuery,
  InvalidAccessControlError,
  isEntityAccessControlAdmin,
  logEntityAccessControl,
  prepareAccessControl,
} from '@kbn/entity-access-control';
import type { AccessControlInput, EntityAccessDecision } from '@kbn/entity-access-control';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import {
  getRunAsPermissions,
  getWorkflowAccessDecisions,
  getWorkflowPermissions,
  pickWorkflowDocumentVersion,
  storedWorkflowAccessControlSchema,
  toWorkflowPermissions,
  WORKFLOW_ACCESS_CONTROL_ROLES,
  WorkflowsManagementApiActions,
} from '@kbn/workflows';
import type {
  RunAsPermissions,
  WorkflowAccessControlRole,
  WorkflowAccessControlUpdateResponseDto,
  WorkflowAccessOperation,
  WorkflowAccessSubject,
  WorkflowDetailDto,
  WorkflowPermissions,
} from '@kbn/workflows';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { WorkflowAccessDeniedError } from './workflow_access_denied_error';
import type { WorkflowCrudService } from './workflow_crud_service';
import { WorkflowIdentities } from './workflow_identities';
import { getSavedRunAs } from './workflow_run_as';
import { SERVICE_ACCOUNT_WORKFLOW_CLUSTER_PRIVILEGE } from '../api/constants';
import { isIndexNotFoundError } from '../api/lib/es_error_helpers';
import { getStoredSpaceId } from '../api/lib/workflow_dto_transform';
import { applyWorkflowVersion, nextWorkflowUpdatedAt } from '../lib/workflow_version';
import type { WorkflowProperties } from '../storage/workflow_storage';
import { workflowIndexName } from '../storage/workflow_storage';

export const WORKFLOW_READ_ACCESS_QUERY = {
  ownerField: 'owner_id',
  accessControlField: 'access_control',
  includeMissing: true,
} as const;

/** Workflow id stored on the executions of an unsaved workflow run from the editor. */
export const EPHEMERAL_WORKFLOW_ID = 'ephemeral-workflow';

/** Workflow id stored on the executions of an unsaved workflow test run from the editor. */
export const INTERNAL_TEST_WORKFLOW_ID = 'internal-test-workflow';

const READABLE_WORKFLOW_IDS_LIMIT = 10000;

const rolePrivileges = {
  viewer: [WorkflowsManagementApiActions.read],
  executor: [WorkflowsManagementApiActions.read, WorkflowsManagementApiActions.execute],
  editor: [
    WorkflowsManagementApiActions.read,
    WorkflowsManagementApiActions.execute,
    WorkflowsManagementApiActions.update,
  ],
} as const;

export interface WorkflowAccessAuditContext {
  core: Pick<CoreStart, 'security'>;
  request?: KibanaRequest;
  id: string;
  spaceId?: string;
  auditOverride?: boolean;
}

const logWorkflowAccess = (
  decision: EntityAccessDecision,
  operation: WorkflowAccessOperation,
  audit?: WorkflowAccessAuditContext
): void => {
  if (!audit || decision === 'allowed') return;
  if (decision === 'admin_override' && audit.auditOverride === false) return;
  logEntityAccessControl(audit.core, audit.request, {
    entityType: 'workflow',
    entityId: audit.id,
    spaceId: audit.spaceId,
    action: decision,
    operation,
  });
};

export const getWorkflowDeleteOperation = (
  workflow: WorkflowAccessSubject,
  force = false
): WorkflowAccessOperation =>
  force && workflow.access_control?.access_mode === 'private' ? 'manage' : 'edit';

export const assertWorkflowOperation = (
  workflow: WorkflowAccessSubject,
  operation: WorkflowAccessOperation,
  profileId: string | undefined,
  audit?: WorkflowAccessAuditContext,
  isAdmin = false
): void => {
  const decision = getWorkflowAccessDecisions(workflow, profileId, isAdmin)[operation];
  logWorkflowAccess(decision, operation, audit);
  if (decision === 'denied') throw new WorkflowAccessDeniedError();
};

export class WorkflowAccessControlService {
  private readonly adminChecks = new WeakMap<KibanaRequest, Promise<boolean>>();
  private readonly runAsPrivileges = new WeakMap<
    KibanaRequest,
    Promise<{ canUpdate: boolean; canBind: boolean }>
  >();
  private readonly executionFilters = new WeakMap<
    KibanaRequest,
    Map<string, Promise<estypes.QueryDslQueryContainer>>
  >();

  constructor(
    private readonly core: CoreStart,
    private readonly crud: Pick<
      WorkflowCrudService,
      'getWorkflowDocumentWithVersion' | 'writeWorkflowDocumentWithOcc'
    >,
    private readonly authz?: SecurityPluginStart['authz'],
    private readonly identities = new WorkflowIdentities(() => core)
  ) {}

  private async isAdmin(request?: KibanaRequest): Promise<boolean> {
    if (!request) return false;
    let check = this.adminChecks.get(request);
    if (!check) {
      check = isEntityAccessControlAdmin(this.core, request, this.authz);
      this.adminChecks.set(request, check);
    }
    return check;
  }

  getProfileId(request: KibanaRequest): Promise<string | undefined> {
    return this.identities.getProfileId(request);
  }

  private async checkRunAsPrivileges(request: KibanaRequest) {
    const { authz } = this;
    if (!authz) return { canUpdate: false, canBind: false };
    const update = authz.actions.api.get(WorkflowsManagementApiActions.update);
    const { privileges } = await authz
      .checkPrivilegesWithRequest(request)
      .atSpace(request.spaceId, {
        kibana: [update],
        elasticsearch: { cluster: [SERVICE_ACCOUNT_WORKFLOW_CLUSTER_PRIVILEGE], index: {} },
      });
    return {
      canUpdate: privileges.kibana.some(
        ({ privilege, authorized }) => privilege === update && authorized
      ),
      canBind: privileges.elasticsearch.cluster.some(
        ({ privilege, authorized }) =>
          privilege === SERVICE_ACCOUNT_WORKFLOW_CLUSTER_PRIVILEGE && authorized
      ),
    };
  }

  private async runAsPermissions(
    workflow: Partial<WorkflowDetailDto> & { spaceId?: string; run_as_activation_id?: string },
    request: KibanaRequest,
    edit: boolean,
    spaceId?: string
  ): Promise<RunAsPermissions> {
    let check = this.runAsPrivileges.get(request);
    if (!check) {
      // Do not fail an otherwise successful read (or a create after persistence) on a hint lookup.
      check = this.checkRunAsPrivileges(request).catch(() => ({
        canUpdate: false,
        canBind: false,
      }));
      this.runAsPrivileges.set(request, check);
    }
    const { canUpdate, canBind } = await check;
    const caller =
      workflow.run_as_owner || workflow.owner_id
        ? await this.identities.resolveCreatorIdentity(request).catch(() => undefined)
        : undefined;
    const effectiveSpaceId = workflow.spaceId ?? getStoredSpaceId(workflow) ?? spaceId;
    const permissions = getRunAsPermissions({
      workflow,
      caller,
      canEdit:
        edit && canUpdate && !workflow.managed && effectiveSpaceId !== GLOBAL_WORKFLOW_SPACE_ID,
      canBind,
      savedRunAs: getSavedRunAs(workflow),
    });
    // A stored mode stays readable across rollbacks, but cannot be selected while disabled.
    if (!this.identities.runAsModesEnabled && permissions.owner.allowed) {
      permissions.owner = { allowed: false };
    }
    if (permissions.initiator.allowed) permissions.initiator = { allowed: false };
    return permissions;
  }

  private async decisions(
    workflow: WorkflowAccessSubject & { createdBy?: string },
    request?: KibanaRequest,
    { allowAdminOverride = true }: { allowAdminOverride?: boolean } = {}
  ): Promise<Record<WorkflowAccessOperation, EntityAccessDecision>> {
    const profileId = request ? await this.getProfileId(request) : undefined;
    const decisions = getWorkflowAccessDecisions(
      workflow,
      profileId,
      allowAdminOverride && (await this.isAdmin(request))
    );
    if (
      decisions.manage !== 'allowed' &&
      !workflow.owner_id &&
      workflow.access_control?.access_mode !== 'private' &&
      request &&
      profileId &&
      this.core.security.authc.getCurrentUser(request)?.username === workflow.createdBy
    ) {
      decisions.manage = 'allowed';
    }
    return decisions;
  }

  async permissions(
    workflow: WorkflowAccessSubject & { createdBy?: string },
    request?: KibanaRequest,
    { allowAdminOverride = true }: { allowAdminOverride?: boolean } = {}
  ): Promise<WorkflowPermissions> {
    const decisions = await this.decisions(workflow, request, { allowAdminOverride });
    return toWorkflowPermissions(decisions);
  }

  async toDto<T extends Partial<WorkflowDetailDto> & { spaceId?: string }>(
    workflow: T,
    request?: KibanaRequest,
    spaceId?: string
  ): Promise<T & { permissions: WorkflowPermissions; run_as_permissions?: RunAsPermissions }> {
    const permissions = await this.permissions(workflow, request);
    const result = { ...workflow, permissions };
    if (request && (this.identities.runAsModesEnabled || workflow.run_as_owner)) {
      result.run_as_permissions = await this.runAsPermissions(
        workflow,
        request,
        permissions.edit,
        spaceId
      );
    }
    if (!permissions.manage) {
      delete result.owner_id;
      delete result.access_control;
      delete result.run_as_owner;
    }
    return result;
  }

  async checkAccess(
    workflow: WorkflowAccessSubject & { id: string; spaceId?: string; createdBy?: string },
    operation: WorkflowAccessOperation,
    request?: KibanaRequest,
    {
      allowAdminOverride = true,
      auditOverride = true,
    }: { allowAdminOverride?: boolean; auditOverride?: boolean } = {}
  ): Promise<boolean> {
    const decision = (await this.decisions(workflow, request, { allowAdminOverride }))[operation];
    logWorkflowAccess(decision, operation, {
      core: this.core,
      request,
      id: workflow.id,
      spaceId: workflow.spaceId,
      auditOverride,
    });
    return decision !== 'denied';
  }

  async assertAccess(
    workflow: WorkflowAccessSubject & { id: string; spaceId?: string; createdBy?: string },
    operation: WorkflowAccessOperation,
    request?: KibanaRequest,
    options?: { allowAdminOverride?: boolean; auditOverride?: boolean }
  ): Promise<void> {
    if (await this.checkAccess(workflow, operation, request, options)) return;
    // A caller who cannot read the workflow must not learn that it exists.
    if ((await this.decisions(workflow, request)).read === 'denied') {
      throw new WorkflowNotFoundError(workflow.id);
    }
    throw new WorkflowAccessDeniedError();
  }

  async readFilter(request?: KibanaRequest) {
    const isAdmin = await this.isAdmin(request);
    return buildEntityReadAccessQuery({
      isAdmin,
      profileId: request ? await this.getProfileId(request) : undefined,
      ...WORKFLOW_READ_ACCESS_QUERY,
    });
  }

  /** Applies workflow ACLs to Kibana execution queries, not direct Elasticsearch reads. */
  async executionFilter(
    spaceId: string,
    request?: KibanaRequest
  ): Promise<estypes.QueryDslQueryContainer> {
    if (!request) return this.buildExecutionFilter(spaceId);
    let filters = this.executionFilters.get(request);
    if (!filters) {
      filters = new Map();
      this.executionFilters.set(request, filters);
    }
    let filter = filters.get(spaceId);
    if (!filter) {
      filter = this.buildExecutionFilter(spaceId, request);
      filters.set(spaceId, filter);
    }
    return filter;
  }

  /**
   * Ids of the workflows in a space the caller can read, or `undefined` when nothing is hidden
   * from them. Interim scope for surfaces that read execution data without the Kibana APIs.
   */
  async readableWorkflowIds(
    spaceId: string,
    request: KibanaRequest,
    { includeManaged }: { includeManaged: boolean }
  ): Promise<string[] | undefined> {
    if (await this.isAdmin(request)) return undefined;
    const access = await this.scanWorkflowAccess(spaceId, await this.getProfileId(request));
    if (!access || access.hidden.length === 0) return undefined;
    const readableIds = access.readable
      .filter(({ managed }) => includeManaged || !managed)
      .map(({ id }) => id);
    // Past this size the id list no longer fits in a request body. Dropping the scope would show
    // the options of hidden workflows, so fail instead.
    if (readableIds.length > READABLE_WORKFLOW_IDS_LIMIT) {
      throw new Error('Too many readable workflows to scope the execution filters.');
    }
    return [...readableIds, EPHEMERAL_WORKFLOW_ID, INTERNAL_TEST_WORKFLOW_ID];
  }

  private async buildExecutionFilter(
    spaceId: string,
    request?: KibanaRequest
  ): Promise<estypes.QueryDslQueryContainer> {
    if (await this.isAdmin(request)) return { match_all: {} };
    const profileId = request ? await this.getProfileId(request) : undefined;
    const access = await this.scanWorkflowAccess(spaceId, profileId);
    if (!access) return { match_all: {} };
    const excluded: estypes.QueryDslQueryContainer[] = [];
    for (let offset = 0; offset < access.hidden.length; offset += 10000) {
      excluded.push({ terms: { workflowId: access.hidden.slice(offset, offset + 10000) } });
    }
    return excluded.length ? { bool: { must_not: excluded } } : { match_all: {} };
  }

  /** Splits the workflows of a space by whether the profile can read them; `undefined` without a workflows index. */
  private async scanWorkflowAccess(
    spaceId: string,
    profileId: string | undefined
  ): Promise<{ readable: Array<{ id: string; managed: boolean }>; hidden: string[] } | undefined> {
    const client = this.core.elasticsearch.client.asInternalUser;
    let pitId: string;
    try {
      const snapshot = await client.openPointInTime({
        index: `${workflowIndexName}-*`,
        keep_alive: '1m',
        ignore_unavailable: true,
        allow_partial_search_results: false,
      });
      pitId = snapshot.id;
    } catch (error) {
      if (isIndexNotFoundError(error)) return undefined;
      throw error;
    }
    const readable: Array<{ id: string; managed: boolean }> = [];
    const hiddenIds: string[] = [];
    let searchAfter: estypes.SortResults | undefined;
    try {
      while (true) {
        const response = await client.search<WorkflowAccessSubject & { managed?: boolean }>({
          pit: { id: pitId, keep_alive: '1m' },
          allow_partial_search_results: false,
          size: 1000,
          _source: ['owner_id', 'access_control', 'managed'],
          sort: ['_shard_doc'],
          ...(searchAfter ? { search_after: searchAfter } : {}),
          query: { terms: { spaceId: [spaceId, GLOBAL_WORKFLOW_SPACE_ID] } },
        });
        if (response.pit_id) pitId = response.pit_id;
        if (response.timed_out || response._shards.failed > 0) {
          throw new Error('Could not determine workflow execution access from incomplete results.');
        }
        for (const { _id: id, _source: source } of response.hits.hits) {
          if (!id || !source) throw new Error('Missing workflow execution access document.');
          const accessControl = storedWorkflowAccessControlSchema.parse(source.access_control);
          const { read } = getWorkflowPermissions(
            { owner_id: source.owner_id, access_control: accessControl },
            profileId
          );
          if (read) {
            readable.push({ id, managed: source.managed === true });
          } else {
            hiddenIds.push(id);
          }
        }
        if (response.hits.hits.length < 1000) break;
        searchAfter = response.hits.hits.at(-1)?.sort;
        if (!searchAfter) throw new Error('Missing execution access filter cursor.');
      }
    } finally {
      await client.closePointInTime({ id: pitId });
    }
    return { readable, hidden: hiddenIds };
  }

  async prepareForSave({
    id,
    spaceId,
    input,
    request,
    existing,
    ownerId: proposedOwner,
  }: {
    id: string;
    spaceId: string;
    input: AccessControlInput<WorkflowAccessControlRole>;
    request: KibanaRequest;
    existing?: WorkflowProperties | null;
    ownerId?: string;
  }): Promise<WorkflowAccessSubject> {
    const { access_mode, entries = [] } = input;
    const { authz } = this;
    const ownerId =
      proposedOwner ?? (access_mode === 'private' ? await this.getProfileId(request) : undefined);
    if (existing?.managed) throw new WorkflowAccessDeniedError();
    if (access_mode === 'private' && !ownerId) {
      logWorkflowAccess('denied', 'manage', { core: this.core, request, id, spaceId });
      throw new WorkflowAccessDeniedError();
    }
    if (existing) await this.assertAccess({ ...existing, id, spaceId }, 'manage', request);
    if (access_mode === 'private') {
      await Promise.all(
        WORKFLOW_ACCESS_CONTROL_ROLES.map(async (role) => {
          const uids = new Set(
            entries
              .filter((entry) => {
                if (entry.role !== role || entry.id === ownerId) return false;
                const previous =
                  existing?.access_control?.access_mode === 'private'
                    ? existing.access_control.entries.find(({ id: uid }) => uid === entry.id)
                    : undefined;
                return (
                  !previous ||
                  WORKFLOW_ACCESS_CONTROL_ROLES.indexOf(role) >
                    WORKFLOW_ACCESS_CONTROL_ROLES.indexOf(previous.role)
                );
              })
              .map(({ id: uid }) => uid)
          );
          if (uids.size > 0) {
            const result = authz
              ? await authz.checkUserProfilesPrivileges(uids).atSpace(spaceId, {
                  kibana: rolePrivileges[role].map((privilege) => authz.actions.api.get(privilege)),
                })
              : undefined;
            if (!result || [...uids].some((uid) => !result.hasPrivilegeUids.includes(uid))) {
              throw new InvalidAccessControlError(
                `Selected users must have the Workflows privileges required for ${role} access in this space.`
              );
            }
          }
        })
      );
    }
    const accessControl = prepareAccessControl({
      input,
      roles: WORKFLOW_ACCESS_CONTROL_ROLES,
      ownerId,
      previous: existing?.access_control,
    });
    return { owner_id: ownerId, access_control: accessControl };
  }

  recordAccessChange(
    id: string,
    request: KibanaRequest,
    document: WorkflowProperties,
    previous?: WorkflowProperties | null
  ): void {
    this.executionFilters.delete(request);
    logEntityAccessControl(this.core, request, {
      entityType: 'workflow',
      entityId: id,
      spaceId: document.spaceId,
      action: 'update',
      previous: previous ?? {},
      current: document,
    });
  }

  async update(
    id: string,
    spaceId: string,
    input: AccessControlInput<WorkflowAccessControlRole>,
    request: KibanaRequest
  ): Promise<WorkflowAccessControlUpdateResponseDto> {
    const stored = await this.crud.getWorkflowDocumentWithVersion(id, spaceId);
    if (!stored) throw new WorkflowNotFoundError(id);
    const { source: existing, seqNo, primaryTerm } = stored;
    const access = await this.prepareForSave({
      id,
      spaceId,
      input,
      request,
      existing,
      ownerId: existing.owner_id,
    });
    const document = await this.crud.writeWorkflowDocumentWithOcc(id, spaceId, {
      request,
      previousDocument: existing,
      ifSeqNo: seqNo,
      ifPrimaryTerm: primaryTerm,
      document: applyWorkflowVersion(
        {
          ...existing,
          ...access,
          updated_at: nextWorkflowUpdatedAt(existing.updated_at, new Date()),
          lastUpdatedBy:
            this.core.security.authc.getCurrentUser(request)?.username ?? existing.lastUpdatedBy,
        },
        existing
      ),
    });
    if (!document.access_control) throw new Error('Access control was not saved.');
    this.recordAccessChange(id, request, document, existing);
    return {
      owner_id: document.owner_id,
      access_control: document.access_control,
      permissions: await this.permissions(document, request),
      lastUpdatedAt: document.updated_at,
      lastUpdatedBy: document.lastUpdatedBy,
      ...pickWorkflowDocumentVersion(document),
    };
  }
}
