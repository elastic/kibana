/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FormServiceAccountBindings } from './check_form_service_account';
import { checkFormServiceAccount, isPrivateWorkflow } from './check_form_service_account';
import type { WorkflowFormOfflineReason, WorkflowFormStatus } from '../../common/forms';
import type { WorkflowFormDto } from '../forms/types';
import type { WorkflowProperties } from '../storage/workflow_storage';

export interface GetWorkflowFormStatusDeps {
  areFormsEnabled: () => Promise<boolean>;
  canEncrypt: boolean;
  serviceAccountBindings: FormServiceAccountBindings;
}

type StatusForm = Pick<WorkflowFormDto, 'workflowId' | 'access' | 'enabled'>;

/** Lists the reasons that need no service account read. */
export const getFormStateReasons = async (
  {
    areFormsEnabled,
    canEncrypt,
  }: Pick<GetWorkflowFormStatusDeps, 'areFormsEnabled' | 'canEncrypt'>,
  { form, workflow }: { form: StatusForm; workflow: WorkflowProperties }
): Promise<WorkflowFormOfflineReason[]> => {
  const reasons: WorkflowFormOfflineReason[] = [];
  if (!(await areFormsEnabled())) reasons.push('forms_disabled');
  if (!form.access) reasons.push('no_access_level');
  if (!form.enabled) reasons.push('form_disabled');
  if (!canEncrypt) reasons.push('encryption_unavailable');
  if (!workflow.enabled) reasons.push('workflow_disabled');
  if (!workflow.valid) reasons.push('workflow_invalid');

  if (isPrivateWorkflow(workflow)) reasons.push('workflow_private');
  return reasons;
};

/**
 * Lists every reason a form does not serve, for authors. The public route stops at the first
 * miss; this reads everything, so the author can fix all of it at once.
 */
export const getWorkflowFormStatus = async (
  { serviceAccountBindings, ...stateDeps }: GetWorkflowFormStatusDeps,
  { form, workflow, spaceId }: { form: StatusForm; workflow: WorkflowProperties; spaceId: string }
): Promise<WorkflowFormStatus> => {
  const reasons = await getFormStateReasons(stateDeps, { form, workflow });
  const accountReason = await checkFormServiceAccount(serviceAccountBindings, {
    workflow,
    workflowId: form.workflowId,
    spaceId,
    canEncrypt: stateDeps.canEncrypt,
  });
  if (accountReason) reasons.push(accountReason);
  return { online: reasons.length === 0, reasons };
};
