/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useSelector } from 'react-redux-v7';
import { getPageTriggerId, isPageTrigger } from '@kbn/workflows';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { getPageShareStatusView, type PageShareStatusView } from './page_share_model';
import { useWorkflowPage } from './use_workflow_page';
import { selectWorkflow } from '../../../entities/workflows/store/workflow_detail/selectors';
import { useWorkflowUrlState } from '../../../hooks/use_workflow_url_state';
import { triggerSchemas } from '../../../trigger_schemas';

/**
 * The graph allocates trigger node ids from the trigger type before any step, and a workflow has
 * at most one page trigger, so its node id is the type.
 */
const PAGE_TRIGGER_NODE_ID = 'page';

export interface PageShareContextValue {
  /** Workflow pages are on (`workflowsManagement.pages.enabled`). */
  readonly isEnabled: boolean;
  readonly workflowId: string | undefined;
  /** The `settings.run_as` of the saved workflow: who page submissions run as. */
  readonly serviceAccountId: string | undefined;
  /** The saved workflow has a page trigger and the user may share it. */
  readonly canShare: boolean;
  /** Page id of the saved page trigger. The page serves the saved definition, not the draft. */
  readonly savedPageId: string | undefined;
  readonly status: PageShareStatusView | undefined;
  /** Shows the sharing settings: the page trigger's panel in the visual editor. */
  readonly openShare: () => void;
}

const noop = () => {};

const PageShareContext = createContext<PageShareContextValue>({
  isEnabled: false,
  workflowId: undefined,
  serviceAccountId: undefined,
  canShare: false,
  savedPageId: undefined,
  status: undefined,
  openShare: noop,
});

/** Sharing state for the workflow page, for the header badge, the trigger panel and the YAML lens. */
export const usePageShare = (): PageShareContextValue => useContext(PageShareContext);

export const PageShareProvider = ({
  workflowId,
  children,
}: {
  readonly workflowId: string | undefined;
  readonly children: React.ReactNode;
}) => {
  const workflow = useSelector(selectWorkflow);
  const { canExecuteWorkflow } = useWorkflowsCapabilities();
  const { isViewingExecution, setEditorView, setSelectedStep } = useWorkflowUrlState();
  // The page API checks this workflow's ACL, like Run and Test do.
  const hasSharePrivilege = canExecuteWorkflow && workflow?.permissions?.execute !== false;

  const isEnabled = Boolean(triggerSchemas.getTriggerSchemaOptions().includePageTrigger);
  const savedPageTrigger = useMemo(
    () => (isEnabled ? workflow?.definition?.triggers?.find(isPageTrigger) : undefined),
    [isEnabled, workflow?.definition?.triggers]
  );
  const savedPageId = savedPageTrigger ? getPageTriggerId(savedPageTrigger) : undefined;
  const { data: sharedPage } = useWorkflowPage(workflowId, savedPageId, {
    enabled: hasSharePrivilege,
  });
  const status = useMemo(
    () => (sharedPage ? getPageShareStatusView(sharedPage, 'header') : undefined),
    [sharedPage]
  );

  const canShare = Boolean(workflowId && savedPageId && hasSharePrivilege && !isViewingExecution);
  // Each URL update reads the current location, so the second one keeps the first one's view.
  const openShare = useCallback(() => {
    setEditorView('graph');
    setSelectedStep(PAGE_TRIGGER_NODE_ID);
  }, [setEditorView, setSelectedStep]);
  const serviceAccountId = workflow?.definition?.settings?.run_as;

  const value = useMemo<PageShareContextValue>(
    () => ({
      isEnabled,
      workflowId,
      serviceAccountId,
      canShare,
      savedPageId,
      status,
      openShare,
    }),
    [isEnabled, workflowId, serviceAccountId, canShare, savedPageId, status, openShare]
  );

  return <PageShareContext.Provider value={value}>{children}</PageShareContext.Provider>;
};
