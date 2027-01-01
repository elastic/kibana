/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { logEntityAccessControl } from '@kbn/entity-access-control';
import { getWorkflowPermissions } from '@kbn/workflows';
import type { EsWorkflowExecution, WorkflowAccessSubject } from '@kbn/workflows';
import { getWorkflowOriginalRequest } from '../service_account_execution';

interface WorkflowAccessContext {
  core: Pick<CoreStart, 'security'>;
  request: KibanaRequest;
  id: string;
  spaceId: string;
}

export const checkWorkflowAccess = (
  workflow: WorkflowAccessSubject,
  profileId: string | undefined,
  { core, request, id, spaceId }: WorkflowAccessContext,
  operation: 'execute' | 'edit' = 'execute'
): boolean => {
  const allowed = getWorkflowPermissions(workflow, profileId)[operation];
  if (!allowed) {
    logEntityAccessControl(core, request, {
      entityType: 'workflow',
      entityId: id,
      spaceId,
      action: 'denied',
      operation,
    });
  }
  return allowed;
};

interface WorkflowAccessOptions {
  id: string;
  spaceId: string;
  operation?: 'execute' | 'edit';
  userMode?: boolean;
}

export interface WorkflowAccessResult {
  allowed: boolean;
  /** The profile used for private workflows and retained for explicit user modes. */
  profileId?: string;
}

/** A user-mode child is started by the parent's credential, never its original caller. */
export const getUserModeStarterProfileId = async (
  request: KibanaRequest,
  core: Pick<CoreStart, 'userProfile' | 'security'>
): Promise<string | undefined> => {
  const { authc, authz } = core.security;
  const principal = authc.getPrincipal(request);
  if (principal?.type === 'service_account' || principal?.type === 'anonymous') return;
  if (principal?.type === 'user' && principal.userProfileId) return principal.userProfileId;
  if (!request.isFakeRequest) {
    if (authz.ols) {
      const resolved = await authz.ols.asScoped(request).getPrincipal();
      return resolved?.type === 'user' ? resolved.id : undefined;
    }
    // A session must not identify a different caller's API key.
    if (await authc.getRedactedSessionId(request)) return;
  }
  return (await core.userProfile.getCurrentProfileId({ request })) ?? undefined;
};

/** Checks access like `hasWorkflowAccess`, and returns the profile the check used. */
export const resolveWorkflowAccess = async (
  workflow: WorkflowAccessSubject,
  request: KibanaRequest,
  core: Pick<CoreStart, 'userProfile' | 'security'>,
  { id, spaceId, operation = 'execute', userMode }: WorkflowAccessOptions
): Promise<WorkflowAccessResult> => {
  const originalRequest = userMode ? request : getWorkflowOriginalRequest(request);
  const profileId = userMode
    ? await getUserModeStarterProfileId(request, core)
    : workflow.access_control?.access_mode === 'private'
      ? ((await core.userProfile.getCurrentProfileId({
          request: originalRequest,
        })) ?? undefined)
      : undefined;
  const allowed = checkWorkflowAccess(
    workflow,
    profileId,
    {
      core,
      request: originalRequest,
      id,
      spaceId,
    },
    operation
  );
  return { allowed, ...(profileId ? { profileId } : {}) };
};

export const hasWorkflowAccess = async (
  workflow: WorkflowAccessSubject,
  request: KibanaRequest,
  core: Pick<CoreStart, 'userProfile' | 'security'>,
  options: WorkflowAccessOptions
): Promise<boolean> => (await resolveWorkflowAccess(workflow, request, core, options)).allowed;

/**
 * Re-checks a run's access with the profile admitted when it started. Runs created before that
 * profile was stored fall back to the request's profile.
 */
export const hasExecutionAccess = async (
  workflow: WorkflowAccessSubject,
  {
    admittedProfileUid,
    effectiveIdentity,
  }: Pick<EsWorkflowExecution, 'admittedProfileUid' | 'effectiveIdentity'>,
  request: KibanaRequest,
  core: Pick<CoreStart, 'userProfile' | 'security'>,
  options: WorkflowAccessOptions
): Promise<boolean> => {
  if (!admittedProfileUid && effectiveIdentity?.type !== 'user') {
    return hasWorkflowAccess(workflow, request, core, options);
  }
  const { id, spaceId, operation = 'execute' } = options;
  return checkWorkflowAccess(
    workflow,
    admittedProfileUid,
    { core, request: getWorkflowOriginalRequest(request), id, spaceId },
    operation
  );
};
