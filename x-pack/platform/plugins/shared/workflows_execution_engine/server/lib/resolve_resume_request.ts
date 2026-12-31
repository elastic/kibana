/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { HTTPAuthorizationHeader, isUiamCredential } from '@kbn/core-security-server';
import { type EsWorkflowExecution, findRunAsMode, type WorkflowRepository } from '@kbn/workflows';
import { isOwnerRun, withOwnerRequest } from './resolve_owner_request';
import { assertRunAsSupported } from './unsupported_run_as_mode';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

type ResumeExecution = Partial<
  Pick<EsWorkflowExecution, 'workflowDefinition' | 'effectiveIdentity'>
>;

export const INITIATOR_CREDENTIAL_ERROR = {
  type: 'InitiatorExecutionError',
  message: 'The workflow initiator credential is missing or invalid.',
} as const;

export const isInitiatorRun = (execution: ResumeExecution): boolean =>
  execution.effectiveIdentity?.type === 'user' &&
  execution.effectiveIdentity.mode === 'initiator' &&
  findRunAsMode(execution.workflowDefinition?.settings?.run_as ?? '') === 'initiator';

/** A user-mode approval only wakes the existing authenticated task. */
export const resolveResumeRequest = (
  execution: ResumeExecution,
  approverRequest?: KibanaRequest
): KibanaRequest | undefined => {
  const { workflowDefinition, effectiveIdentity } = execution;
  const mode = findRunAsMode(workflowDefinition?.settings?.run_as ?? '');
  if (mode && effectiveIdentity?.type === 'user' && mode === effectiveIdentity.mode) {
    return;
  }
  assertRunAsSupported(workflowDefinition?.settings, effectiveIdentity);
  // A bound run mints its service account when it resumes, with the approver as its caller.
  return approverRequest;
};

/** Check the recorded activation and run `callback` with the scoped owner request. */
export const withOwnerResumeRequest = async <T>(
  execution: EsWorkflowExecution,
  spaceId: string,
  workflows: Pick<WorkflowRepository, 'getWorkflow'>,
  dependencies: ContextDependencies,
  callback: (runRequest: KibanaRequest) => Promise<T>,
  options?: { signal: AbortSignal; onError: (error: Error) => void }
): Promise<T> => {
  if (!isOwnerRun(execution) || execution.spaceId !== spaceId) {
    throw Boom.conflict('This workflow owner activation is no longer current.');
  }
  const signal = options?.signal;
  const workflow = await workflows.getWorkflow(execution.workflowId, spaceId, { signal });
  throwIfWorkflowTaskAborted(signal);
  if (!workflow) throw Boom.conflict('This workflow owner activation is no longer current.');
  return withOwnerRequest(
    workflow,
    spaceId,
    dependencies,
    ({ runRequest }) => callback(runRequest),
    execution,
    options
  );
};

/** Verify that the recorded Owner activation is still valid before waking a paused run. */
export const assertOwnerCanResume = async (
  execution: EsWorkflowExecution,
  spaceId: string,
  workflows: Pick<WorkflowRepository, 'getWorkflow'>,
  dependencies: ContextDependencies
): Promise<void> => {
  await withOwnerResumeRequest(execution, spaceId, workflows, dependencies, async () => undefined);
};

const invalid = () => Boom.forbidden(INITIATOR_CREDENTIAL_ERROR.message);

const handleInitiatorFailure = (error: unknown): never => {
  const err = error as { statusCode?: number; meta?: { statusCode?: number } } | undefined;
  const status = err?.statusCode ?? err?.meta?.statusCode;
  if (status === 401 || status === 403) throw invalid();
  throw error;
};

/** Authenticate the retained task itself; never acquire another credential for an Initiator. */
export const assertInitiatorRequest = async (
  execution: EsWorkflowExecution,
  request: KibanaRequest,
  {
    coreStart: core,
    resolveUiamKeyCreator,
  }: Pick<ContextDependencies, 'coreStart' | 'resolveUiamKeyCreator'>,
  signal?: AbortSignal
): Promise<void> => {
  const identity = execution.effectiveIdentity;
  if (
    identity?.type !== 'user' ||
    identity.mode !== 'initiator' ||
    request.spaceId !== execution.spaceId
  ) {
    throw invalid();
  }
  const { security } = core.elasticsearch.client.asScoped(request).asCurrentUser;
  const user = await security.authenticate({}, { signal }).catch(handleInitiatorFailure);
  if (user.enabled === false || user.username !== identity.username) throw invalid();
  const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
  if (authorization && isUiamCredential(authorization)) {
    if (authorization.scheme.toLowerCase() !== 'apikey' || !identity.profileUid) throw invalid();
    if (!resolveUiamKeyCreator) throw invalid();
    const uid = await resolveUiamKeyCreator(request).catch(handleInitiatorFailure);
    if (uid !== identity.profileUid) throw invalid();
    return;
  }
  const id = user.api_key?.id;
  if (!id) throw invalid();

  // A retained fake request carries cached profile data. Ask ES for the authenticated key's creator.
  const { api_keys: keys } = await security
    .getApiKey({ id, with_profile_uid: true }, { signal })
    .catch(handleInitiatorFailure);
  const key = keys.find((candidate) => candidate.id === id);
  if (
    !key ||
    key.invalidated ||
    key.username !== identity.username ||
    (identity.profileUid
      ? key.profile_uid !== identity.profileUid
      : !identity.realm || key.realm !== identity.realm)
  ) {
    throw invalid();
  }
};
