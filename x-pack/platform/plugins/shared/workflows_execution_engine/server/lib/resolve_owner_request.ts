/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import pLimit from 'p-limit';
import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ExecutionCredentialDecryptionError } from '@kbn/task-manager-plugin/server';
import type { EsWorkflow, EsWorkflowExecution, WorkflowEffectiveIdentity } from '@kbn/workflows';
import { findRunAsMode, WorkflowsManagementApiActions } from '@kbn/workflows';
import {
  authenticateOwnerCredentialRequest,
  checkOwnerExecuteAccess,
  checkOwnerProfilesExecuteAccess,
  matchesOwnerActivation,
  type OwnerCredentialCheckResult,
  type OwnerCredentialParams,
  type OwnerCredentialStatusResult,
  type OwnerProfileAccess,
  resolveOwnerActivation,
  withVerifiedOwnerCredential,
} from '@kbn/workflows/server';
import type { ContextDependencies } from '../workflow_context_manager/types';
import {
  throwIfWorkflowTaskAborted,
  WorkflowTaskManagerAbortError,
} from '../workflow_task_shutdown';

export type StoredWorkflow = Pick<
  EsWorkflow,
  | 'enabled'
  | 'definition'
  | 'managed'
  | 'workflowUid'
  | 'owner_id'
  | 'access_control'
  | 'run_as_owner'
  | 'run_as_activation_id'
> & { spaceId?: string; deleted_at?: Date | null };

export interface ResolvedOwnerRequest {
  runRequest: KibanaRequest;
  effectiveIdentity: WorkflowEffectiveIdentity;
}

export type BulkOwnerResolution = ResolvedOwnerRequest | { error: Error };

type OwnerDependencies = Pick<ContextDependencies, 'authz' | 'coreStart' | 'ownerCredentials'>;
type OwnerExecution = Pick<EsWorkflowExecution, 'spaceId' | 'workflowUid' | 'effectiveIdentity'>;

const unavailable = () =>
  Boom.serverUnavailable('The workflow owner credential is unavailable. Please retry.');
const repair = () =>
  Boom.forbidden(
    'The workflow owner credential is missing or invalid. Ask the owner to repair it.'
  );
const accessDenied = () => Boom.forbidden('The workflow owner no longer has access to run it.');
const stale = () => Boom.conflict('This workflow owner activation is no longer current.');

export const isOwnerWorkflow = (workflow?: Pick<EsWorkflow, 'definition'> | null): boolean =>
  findRunAsMode(workflow?.definition?.settings?.run_as ?? '') === 'owner';

export const isOwnerRun = (execution: EsWorkflowExecution): boolean =>
  execution.effectiveIdentity?.type === 'user' &&
  execution.effectiveIdentity.mode === 'owner' &&
  isOwnerWorkflow({ definition: execution.workflowDefinition }) &&
  !execution.isEphemeral &&
  !execution.stepId &&
  !execution.context?.debug &&
  !execution.context?.contextOverride;

export const getOwnerExecutionError = (error: unknown) => ({
  type: 'OwnerExecutionError',
  message: Boom.isBoom(error) ? error.message : 'Could not verify workflow owner access.',
});

export const getOwnerEffectiveIdentity = ({ owner, activationId }: OwnerCredentialParams) => ({
  type: 'user' as const,
  mode: 'owner' as const,
  username: owner.username,
  realm: owner.realm,
  profileUid: owner.profile_uid,
  activationId,
});

/** Checks the calling credential itself, not the user who originally started the parent. */
export const assertParentCanExecute = async (
  request: KibanaRequest,
  spaceId: string,
  { authz }: OwnerDependencies
): Promise<void> => {
  if (!authz) throw unavailable();
  const { hasAllRequested } = await authz.checkPrivilegesWithRequest(request).atSpace(spaceId, {
    kibana: [authz.actions.api.get(WorkflowsManagementApiActions.execute)],
  });
  if (!hasAllRequested) {
    throw Boom.forbidden(
      'The parent workflow lacks permission to execute workflows in this space.'
    );
  }
};

const currentActivation = (
  workflow: StoredWorkflow,
  spaceId: string,
  expected?: OwnerExecution
): OwnerCredentialParams => {
  if (!isOwnerWorkflow(workflow) || workflow.deleted_at || workflow.spaceId !== spaceId) {
    throw stale();
  }
  const params = resolveOwnerActivation(workflow);
  if (!params) {
    throw Boom.conflict('The workflow owner or activation metadata is missing.');
  }
  if (expected && !matchesOwnerActivation(params, expected)) throw stale();
  return params;
};

const checkProfiles = (
  { authz, coreStart }: OwnerDependencies,
  spaceId: string,
  uids: Set<string>,
  onError?: (error: Error) => void
): Promise<OwnerProfileAccess> =>
  checkOwnerProfilesExecuteAccess(
    { authz, userProfile: coreStart.userProfile, onError },
    spaceId,
    uids
  );

const errorForCredentialStatus = (
  status: Exclude<OwnerCredentialStatusResult['status'], 'valid'>
): Error => {
  switch (status) {
    case 'needs_repair':
      return repair();
    case 'access_denied':
      return accessDenied();
    case 'unavailable':
      return unavailable();
  }
};

const assertCredentialValid = (result: OwnerCredentialCheckResult): KibanaRequest => {
  if (result.status === 'valid') return result.request;
  throw errorForCredentialStatus(result.status);
};

const assertOwnerAccess = (
  workflow: StoredWorkflow,
  params: OwnerCredentialParams,
  profiles: OwnerProfileAccess
) => {
  const status = checkOwnerExecuteAccess(workflow, params, profiles);
  if (status !== 'valid') throw errorForCredentialStatus(status);
};

const verifyOwnerDeps = (dependencies: OwnerDependencies) => ({
  credentials: dependencies.ownerCredentials,
  elasticsearch: dependencies.coreStart.elasticsearch,
  isNotFoundError: SavedObjectsErrorHelpers.isNotFoundError,
  isDecryptionError: (error: Error) => error instanceof ExecutionCredentialDecryptionError,
});

/** Resolve an authenticated owner request from a current server-side workflow snapshot for the callback lifetime. */
export const withOwnerRequest = async <T>(
  workflow: StoredWorkflow,
  spaceId: string,
  dependencies: OwnerDependencies,
  callback: (owner: ResolvedOwnerRequest) => Promise<T>,
  expected?: OwnerExecution,
  options?: { signal?: AbortSignal; onError?: (error: Error) => void }
): Promise<T> => {
  const signal = options?.signal;
  throwIfWorkflowTaskAborted(signal);
  // Profile and credential-store calls have no signal API. Stop waiting on abort, and
  // detach before entering execution so cancellation never races an active runner.
  const aborted = Promise.withResolvers<never>();
  const abort = () => aborted.reject(signal?.reason ?? new WorkflowTaskManagerAbortError());
  const detach = () => signal?.removeEventListener('abort', abort);
  signal?.addEventListener('abort', abort, { once: true });
  const verify = async () => {
    const params = currentActivation(workflow, spaceId, expected);
    const profiles = await checkProfiles(
      dependencies,
      spaceId,
      new Set([params.owner.profile_uid]),
      options?.onError
    );
    throwIfWorkflowTaskAborted(options?.signal);
    assertOwnerAccess(workflow, params, profiles);
    const effectiveIdentity = getOwnerEffectiveIdentity(params);
    const result = await withVerifiedOwnerCredential(
      params,
      { ...verifyOwnerDeps(dependencies), ...options },
      (runRequest) => {
        detach();
        throwIfWorkflowTaskAborted(signal);
        return callback({ runRequest, effectiveIdentity });
      }
    );
    if (result.status !== 'valid') throw errorForCredentialStatus(result.status);
    return result.value;
  };
  try {
    return await Promise.race([verify(), aborted.promise]);
  } finally {
    detach();
  }
};

const BULK_CREDENTIAL_CONCURRENCY = 5;

/** Finish all in-flight work before closing the batch's scoped requests, even on error. */
export const forEachCredentialGroup = async <K, V>(
  groups: Iterable<readonly [K, V]>,
  work: (key: K, value: V) => Promise<void>
): Promise<void> => {
  const limit = pLimit(BULK_CREDENTIAL_CONCURRENCY);
  const results = await Promise.allSettled(
    Array.from(groups, ([key, value]) => limit(() => work(key, value)))
  );
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
};

/** Keep one verified request per admitted Owner workflow open until the batch finishes. */
export const withBulkOwnerRequests = async <T>(
  entries: Array<{ workflow: StoredWorkflow; spaceId: string }>,
  dependencies: OwnerDependencies,
  callback: (resolved: Map<StoredWorkflow, BulkOwnerResolution>) => Promise<T>
): Promise<T> => {
  const resolved = new Map<StoredWorkflow, BulkOwnerResolution>();
  const activations = new Map<StoredWorkflow, OwnerCredentialParams>();
  entries.forEach(({ workflow, spaceId }) => {
    if (activations.has(workflow) || resolved.has(workflow)) return;
    try {
      activations.set(workflow, currentActivation(workflow, spaceId));
    } catch (error) {
      resolved.set(workflow, { error: error instanceof Error ? error : new Error(String(error)) });
    }
  });

  if (!activations.size) return callback(resolved);
  const bySpace = Map.groupBy(activations.values(), (params) => params.spaceId);
  const accessBySpace = new Map<string, OwnerProfileAccess>();
  await forEachCredentialGroup(bySpace, async (spaceId, group) => {
    const uids = new Set(group.map(({ owner }) => owner.profile_uid));
    accessBySpace.set(spaceId, await checkProfiles(dependencies, spaceId, uids));
  });

  const deps = verifyOwnerDeps(dependencies);
  const release = Promise.withResolvers<void>();
  const scopes: Array<Promise<void>> = [];
  try {
    await forEachCredentialGroup(activations, async (workflow, params) => {
      const profiles = accessBySpace.get(params.spaceId) ?? null;
      const status = checkOwnerExecuteAccess(workflow, params, profiles);
      if (status !== 'valid') {
        resolved.set(workflow, { error: errorForCredentialStatus(status) });
        return;
      }

      // Limit acquisition, not the lifetime of the callback: holding a permit until
      // scheduling finishes would deadlock batches larger than the concurrency limit.
      const opened = Promise.withResolvers<void>();
      const scope = withVerifiedOwnerCredential(params, deps, (runRequest) => {
        resolved.set(workflow, {
          runRequest,
          effectiveIdentity: getOwnerEffectiveIdentity(params),
        });
        opened.resolve();
        return release.promise;
      }).then((result) => {
        if (result.status !== 'valid') {
          resolved.set(workflow, { error: errorForCredentialStatus(result.status) });
        }
      });
      scopes.push(scope);
      await Promise.race([opened.promise, scope]);
    });
    return await callback(resolved);
  } finally {
    release.resolve();
    await Promise.all(scopes);
  }
};

/** Validate the admitted task's own credential on wake-up; never trade it for another activation. */
export const assertOwnerRunCurrent = async (
  workflow: StoredWorkflow,
  execution: EsWorkflowExecution,
  request: KibanaRequest,
  dependencies: OwnerDependencies,
  options?: { signal?: AbortSignal; onError?: (error: Error) => void }
): Promise<void> => {
  if (!workflow.enabled && !execution.isTestRun) throw Boom.forbidden('The workflow is disabled.');
  const params = currentActivation(workflow, execution.spaceId, execution);
  const uid = params.owner.profile_uid;
  const profiles = await checkProfiles(
    dependencies,
    execution.spaceId,
    new Set([uid]),
    options?.onError
  );
  throwIfWorkflowTaskAborted(options?.signal);
  assertOwnerAccess(workflow, params, profiles);
  assertCredentialValid(
    await authenticateOwnerCredentialRequest(
      request,
      params,
      dependencies.coreStart.elasticsearch,
      options
    )
  );
};
