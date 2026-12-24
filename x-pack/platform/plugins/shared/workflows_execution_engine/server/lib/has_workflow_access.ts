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
}

export interface WorkflowAccessResult {
  allowed: boolean;
  /** The profile the check resolved. Only private workflows resolve one. */
  profileId?: string;
}

/** Checks access like `hasWorkflowAccess`, and returns the profile the check used. */
export const resolveWorkflowAccess = async (
  workflow: WorkflowAccessSubject,
  request: KibanaRequest,
  core: Pick<CoreStart, 'userProfile' | 'security'>,
  { id, spaceId, operation = 'execute' }: WorkflowAccessOptions
): Promise<WorkflowAccessResult> => {
  const originalRequest = getWorkflowOriginalRequest(request);
  const profileId =
    workflow.access_control?.access_mode === 'private'
      ? ((await core.userProfile.getCurrentProfileId({ request: originalRequest })) ?? undefined)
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
  { admittedProfileUid }: Pick<EsWorkflowExecution, 'admittedProfileUid'>,
  request: KibanaRequest,
  core: Pick<CoreStart, 'userProfile' | 'security'>,
  options: WorkflowAccessOptions
): Promise<boolean> => {
  if (!admittedProfileUid) {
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
