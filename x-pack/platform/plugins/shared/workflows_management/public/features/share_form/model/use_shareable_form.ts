/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useSelector } from 'react-redux-v7';
import type { ConcurrencySettings, WorkflowListItemDto } from '@kbn/workflows';
import { getFormTriggerId, isFormTrigger } from '@kbn/workflows';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { selectWorkflow } from '../../../entities/workflows/store/workflow_detail/selectors';
import { triggerSchemas } from '../../../trigger_schemas';

export interface ShareableForm {
  workflowId: string;
  formId: string;
  /** The `settings.run_as` of the saved workflow, so the author knows who submissions run as. */
  serviceAccountId?: string;
  /** The `settings.concurrency` of the saved workflow, which limits parallel submissions. */
  concurrency?: ConcurrencySettings;
}

/**
 * The form of a saved workflow, when the user can share it. Every form entry point uses this, so
 * they show for the same workflows and users.
 */
export const getShareableForm = (
  workflow: Pick<WorkflowListItemDto, 'id' | 'definition' | 'permissions'> | undefined,
  canExecuteWorkflow: boolean
): ShareableForm | undefined => {
  // The form API checks this workflow's ACL, like Run and Test do.
  if (!workflow?.id || !canExecuteWorkflow || workflow.permissions?.execute === false) {
    return undefined;
  }
  if (!triggerSchemas.getTriggerSchemaOptions().includeFormTrigger) {
    return undefined;
  }
  // The form serves the saved definition, so this follows the saved form trigger.
  const trigger = workflow.definition?.triggers?.find(isFormTrigger);
  if (!trigger) {
    return undefined;
  }
  return {
    workflowId: workflow.id,
    formId: getFormTriggerId(trigger),
    serviceAccountId: workflow.definition?.settings?.run_as,
    concurrency: workflow.definition?.settings?.concurrency,
  };
};

/** The shareable form of the workflow open in the editor. */
export const useShareableForm = (): ShareableForm | undefined => {
  const workflow = useSelector(selectWorkflow);
  const { canExecuteWorkflow } = useWorkflowsCapabilities();
  return useMemo(
    () => getShareableForm(workflow, canExecuteWorkflow),
    [workflow, canExecuteWorkflow]
  );
};
