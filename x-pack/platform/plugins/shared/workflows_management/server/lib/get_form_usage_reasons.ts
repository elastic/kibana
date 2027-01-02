/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFormTriggerId, isFormTrigger } from '@kbn/workflows';
import { checkFormServiceAccount } from './check_form_service_account';
import type { GetWorkflowFormStatusDeps } from './get_workflow_form_status';
import { getFormStateReasons } from './get_workflow_form_status';
import type { WorkflowFormUsageReason } from '../../common/forms';
import type { WorkflowFormAttributes } from '../forms/form_saved_object';
import type { WorkflowProperties } from '../storage/workflow_storage';

export interface GetFormUsageReasonsDeps extends GetWorkflowFormStatusDeps {
  /** Reads a workflow of the space. Returns null for a soft-deleted or global workflow. */
  getWorkflowSource: (id: string, spaceId: string) => Promise<WorkflowProperties | null>;
  /** The license and offering gate of the public form route. */
  isWorkflowsAvailable: boolean;
}

export type FormUsageAttributes = Pick<
  WorkflowFormAttributes,
  'workflowId' | 'formId' | 'access' | 'enabled' | 'workflowCreatedAt'
>;

/** A usage check whose service account read failed. It keeps the reasons found without the read. */
export class FormAccountCheckError extends Error {
  constructor(
    public readonly reasons: WorkflowFormUsageReason[],
    cause: unknown
  ) {
    super(`Form service account check failed: ${cause}`);
  }
}

/**
 * Lists every reason a published form does not serve a visitor now, for usage telemetry. It
 * covers the author status and the misses that only the public route finds. No reason means the
 * form is online. Throws `FormAccountCheckError` when the service account read fails.
 */
export const getFormUsageReasons = async (
  {
    getWorkflowSource,
    isWorkflowsAvailable,
    serviceAccountBindings,
    ...stateDeps
  }: GetFormUsageReasonsDeps,
  { form, spaceId }: { form: FormUsageAttributes; spaceId: string }
): Promise<WorkflowFormUsageReason[]> => {
  const reasons: WorkflowFormUsageReason[] = isWorkflowsAvailable ? [] : ['workflows_unavailable'];
  const workflow = await getWorkflowSource(form.workflowId, spaceId);
  if (!workflow) {
    return [...reasons, 'workflow_not_found'];
  }
  // A form of an earlier workflow with the same id: the state of the new workflow says nothing.
  if (workflow.created_at !== form.workflowCreatedAt) {
    return [...reasons, 'stale_form'];
  }
  for (const reason of await getFormStateReasons(stateDeps, { form, workflow })) {
    if (reason !== 'no_access_level') reasons.push(reason);
  }
  const hasTrigger = workflow.definition?.triggers.some(
    (trigger) => isFormTrigger(trigger) && getFormTriggerId(trigger) === form.formId
  );
  if (!hasTrigger) reasons.push('trigger_missing');
  const accountReason = await checkFormServiceAccount(serviceAccountBindings, {
    workflow,
    workflowId: form.workflowId,
    spaceId,
    canEncrypt: stateDeps.canEncrypt,
  }).catch((error) => {
    throw new FormAccountCheckError(reasons, error);
  });
  if (accountReason) reasons.push(accountReason);
  return reasons;
};
