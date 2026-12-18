/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFormTriggerId, isFormTrigger } from '@kbn/workflows';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type { FormServiceAccountBindings } from './check_form_service_account';
import { checkFormServiceAccount, isPrivateWorkflow } from './check_form_service_account';
import type { WorkflowFormObjectRef, WorkflowFormRef } from '../forms/form_secret';
import type { WorkflowFormMissReason } from '../forms/types';
import type { WorkflowFormsSystemClient } from '../forms/workflow_forms_system_client';
import type { WorkflowProperties } from '../storage/workflow_storage';

export interface ResolveWorkflowFormDeps {
  /** Reads a workflow of the space. Returns null for a soft-deleted or global workflow. */
  getWorkflowSource: (id: string, spaceId: string) => Promise<WorkflowProperties | null>;
  formsSystemClient: Pick<WorkflowFormsSystemClient, 'verifyFormSecret'>;
  serviceAccountBindings: FormServiceAccountBindings;
}

/** `ref` is the form the link id named, set once its secret matched. */
export type ResolveWorkflowFormResult =
  | { workflow: WorkflowProperties; ref: WorkflowFormRef }
  | { reason: WorkflowFormMissReason; ref?: WorkflowFormRef };

/**
 * Returns the workflow behind a form URL, or why the form must not run. The reason is for the
 * audit log: the visitor gets the same 404 for every miss. The secret is checked first, against
 * the form alone, so a visitor without it costs one form read and learns nothing about the
 * workflow.
 */
export const resolveWorkflowForm = async (
  { getWorkflowSource, formsSystemClient, serviceAccountBindings }: ResolveWorkflowFormDeps,
  { form, secret }: { form: WorkflowFormObjectRef; secret: string }
): Promise<ResolveWorkflowFormResult> => {
  if (form.spaceId === GLOBAL_WORKFLOW_SPACE_ID) {
    return { reason: 'global_space' };
  }
  const verified = await formsSystemClient.verifyFormSecret(form, secret);
  if ('reason' in verified) {
    return verified;
  }
  const { ref } = verified;
  const workflow = await getWorkflowSource(ref.workflowId, ref.spaceId);
  if (!workflow) {
    return { reason: 'workflow_not_found', ref };
  }
  // A form of an earlier workflow with the same id, left by a failed retire.
  if (workflow.created_at !== verified.workflowCreatedAt) {
    return { reason: 'stale_form', ref };
  }
  if (!workflow.enabled) {
    return { reason: 'workflow_disabled', ref };
  }
  if (!workflow.valid) {
    return { reason: 'workflow_invalid', ref };
  }
  const hasTrigger = workflow.definition?.triggers.some(
    (trigger) => isFormTrigger(trigger) && getFormTriggerId(trigger) === ref.formId
  );
  if (!hasTrigger) {
    return { reason: 'trigger_missing', ref };
  }
  if (isPrivateWorkflow(workflow)) {
    return { reason: 'workflow_private', ref };
  }
  // The form runs without the visitor's identity, so its service account must be able to run it.
  const accountReason = await checkFormServiceAccount(serviceAccountBindings, {
    workflow,
    workflowId: ref.workflowId,
    spaceId: ref.spaceId,
  });
  return accountReason ? { reason: accountReason, ref } : { workflow, ref };
};
