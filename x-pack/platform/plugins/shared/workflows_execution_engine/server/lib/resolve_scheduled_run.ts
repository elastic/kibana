/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { EsWorkflow, WorkflowEffectiveIdentity } from '@kbn/workflows';
import {
  computeDefinitionBinding,
  getOwnerCredentialParams,
  type OwnerCredentialParams,
} from '@kbn/workflows/server';
import { resolveWorkflowAccess } from './has_workflow_access';
import { isInitiatorWorkflow } from './resolve_initiator_request';
import {
  getOwnerEffectiveIdentity,
  getOwnerExecutionError,
  isOwnerWorkflow,
  withOwnerRequest,
} from './resolve_owner_request';
import { withRunRequest } from './resolve_run_request';
import { UNSUPPORTED_INITIATOR } from './unsupported_run_as_mode';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

export type ScheduledTaskParams = Pick<OwnerCredentialParams, 'spaceId'> &
  Partial<Pick<OwnerCredentialParams, 'workflowUid' | 'activationId'>> & {
    workflowId: string;
    definitionHash?: string;
  };

/** Older keyed schedules can predate the hash. An Owner schedule must match all three fields. */
export const matchesScheduledWorkflow = (
  workflow: EsWorkflow,
  { definitionHash, workflowUid, activationId }: ScheduledTaskParams
): boolean => {
  if (definitionHash !== undefined && definitionHash !== computeDefinitionBinding(workflow))
    return false;
  if (!isOwnerWorkflow(workflow)) return activationId === undefined && workflowUid === undefined;
  return Boolean(
    definitionHash &&
    workflowUid &&
    activationId &&
    workflowUid === workflow.workflowUid &&
    activationId === workflow.run_as_activation_id
  );
};

export type ScheduledRun =
  | { action: 'missing_request' }
  | { action: 'access_removed' }
  | ({
      action: 'record';
      effectiveIdentity?: WorkflowEffectiveIdentity;
      admittedProfileUid?: string;
      starterRequest?: KibanaRequest;
    } & (
      | { runRequest: KibanaRequest; identityError?: never }
      | { runRequest?: never; identityError: { type: string; message: string } }
    ));

/** An Owner tick has no starter request and records a failed execution if the owner cannot run. */
export const withScheduledRun = async <T>(
  workflow: EsWorkflow,
  spaceId: string,
  dependencies: ContextDependencies,
  fakeRequest: KibanaRequest | undefined,
  verification: { signal: AbortSignal; onError: (error: Error) => void },
  callback: (admission: ScheduledRun) => Promise<T>
): Promise<T> => {
  if (isInitiatorWorkflow(workflow)) {
    return callback({
      action: 'record',
      identityError: {
        type: 'InitiatorExecutionError',
        message: UNSUPPORTED_INITIATOR,
      },
    });
  }
  if (isOwnerWorkflow(workflow)) {
    let entered = false;
    try {
      return await withOwnerRequest(
        workflow,
        spaceId,
        dependencies,
        (owner) => {
          entered = true;
          return callback({
            action: 'record',
            ...owner,
            admittedProfileUid: workflow.run_as_owner?.profile_uid,
          });
        },
        undefined,
        verification
      );
    } catch (error) {
      if (entered) throw error;
      throwIfWorkflowTaskAborted(verification.signal);
      const params = getOwnerCredentialParams(workflow, spaceId);
      return callback({
        action: 'record',
        effectiveIdentity: params && getOwnerEffectiveIdentity(params),
        identityError: getOwnerExecutionError(error),
      });
    }
  }

  if (!fakeRequest) {
    return callback({ action: 'missing_request' });
  }
  return withRunRequest(
    {
      starterRequest: fakeRequest,
      workflow,
    },
    async (requests) => {
      const access = await resolveWorkflowAccess(workflow, fakeRequest, dependencies.coreStart, {
        id: workflow.id,
        spaceId,
      });
      if (!access.allowed) return callback({ action: 'access_removed' });
      return callback({ action: 'record', ...requests, admittedProfileUid: access.profileId });
    }
  );
};
