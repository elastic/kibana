/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useSelector } from 'react-redux-v7';
import { getFormTriggerId, isFormTrigger } from '@kbn/workflows';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { type FormShareStatusView, getFormShareStatusView } from './form_share_model';
import { useWorkflowForm } from './use_workflow_form';
import { selectWorkflow } from '../../../entities/workflows/store/workflow_detail/selectors';
import { useWorkflowUrlState } from '../../../hooks/use_workflow_url_state';
import { triggerSchemas } from '../../../trigger_schemas';

/**
 * The graph allocates trigger node ids from the trigger type before any step, and a workflow has
 * at most one form trigger, so its node id is the type.
 */
const FORM_TRIGGER_NODE_ID = 'form';

export interface FormShareContextValue {
  /** Workflow forms are on (`workflowsManagement.forms.enabled`). */
  readonly isEnabled: boolean;
  readonly workflowId: string | undefined;
  /** The `settings.run_as` of the saved workflow: who form submissions run as. */
  readonly serviceAccountId: string | undefined;
  /** The saved workflow has a form trigger and the user may share it. */
  readonly canShare: boolean;
  /** Form id of the saved form trigger. The form serves the saved definition, not the draft. */
  readonly savedFormId: string | undefined;
  readonly status: FormShareStatusView | undefined;
  /** Shows the sharing settings: the form trigger's panel in the visual editor. */
  readonly openShare: () => void;
}

const noop = () => {};

const FormShareContext = createContext<FormShareContextValue>({
  isEnabled: false,
  workflowId: undefined,
  serviceAccountId: undefined,
  canShare: false,
  savedFormId: undefined,
  status: undefined,
  openShare: noop,
});

/** Sharing state for the workflow form, for the header badge, the trigger panel and the YAML lens. */
export const useFormShare = (): FormShareContextValue => useContext(FormShareContext);

export const FormShareProvider = ({
  workflowId,
  children,
}: {
  readonly workflowId: string | undefined;
  readonly children: React.ReactNode;
}) => {
  const workflow = useSelector(selectWorkflow);
  const { canExecuteWorkflow } = useWorkflowsCapabilities();
  const { isViewingExecution, setEditorView, setSelectedStep } = useWorkflowUrlState();
  // The form API checks this workflow's ACL, like Run and Test do.
  const hasSharePrivilege = canExecuteWorkflow && workflow?.permissions?.execute !== false;

  const isEnabled = Boolean(triggerSchemas.getTriggerSchemaOptions().includeFormTrigger);
  const savedFormTrigger = useMemo(
    () => (isEnabled ? workflow?.definition?.triggers?.find(isFormTrigger) : undefined),
    [isEnabled, workflow?.definition?.triggers]
  );
  const savedFormId = savedFormTrigger ? getFormTriggerId(savedFormTrigger) : undefined;
  const { data: sharedForm } = useWorkflowForm(workflowId, savedFormId, {
    enabled: hasSharePrivilege,
  });
  const status = useMemo(
    () => (sharedForm ? getFormShareStatusView(sharedForm, 'header') : undefined),
    [sharedForm]
  );

  const canShare = Boolean(workflowId && savedFormId && hasSharePrivilege && !isViewingExecution);
  // Each URL update reads the current location, so the second one keeps the first one's view.
  const openShare = useCallback(() => {
    setEditorView('graph');
    setSelectedStep(FORM_TRIGGER_NODE_ID);
  }, [setEditorView, setSelectedStep]);
  const serviceAccountId = workflow?.definition?.settings?.run_as;

  const value = useMemo<FormShareContextValue>(
    () => ({
      isEnabled,
      workflowId,
      serviceAccountId,
      canShare,
      savedFormId,
      status,
      openShare,
    }),
    [isEnabled, workflowId, serviceAccountId, canShare, savedFormId, status, openShare]
  );

  return <FormShareContext.Provider value={value}>{children}</FormShareContext.Provider>;
};
