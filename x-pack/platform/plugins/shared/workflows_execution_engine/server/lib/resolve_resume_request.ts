/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { type EsWorkflowExecution, findRunAsMode, type WorkflowRepository } from '@kbn/workflows';
import { isOwnerRun, withOwnerRequest } from './resolve_owner_request';
import { assertRunAsSupported } from './unsupported_run_as_mode';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

type ResumeExecution = Partial<
  Pick<EsWorkflowExecution, 'workflowDefinition' | 'effectiveIdentity'>
>;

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
