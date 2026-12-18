/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import type { ExecutionStatus } from '@kbn/workflows';
import { PLUGIN_ID } from '../../../common';
import { useKibana } from '../use_kibana';

/** Minimal execution info needed to link to a workflow execution (child or parent). */
export interface WorkflowExecutionLinkInfo {
  workflowId: string;
  executionId: string;
  workflowName: string;
  status: ExecutionStatus;
}

export interface UseNavigateToExecutionParams {
  workflowId: string;
  executionId?: string;
}

/** App path of the workflow executions view, optionally opened on one execution. */
export const getExecutionPath = (workflowId: string, executionId?: string): string =>
  executionId
    ? `/${workflowId}?tab=executions&executionId=${executionId}`
    : `/${workflowId}?tab=executions`;

/**
 * Returns navigate function and href for the workflow executions view.
 * Use href on a link so users can see the destination and open in a new tab;
 * use onClick with preventDefault for SPA navigation.
 */
export function useNavigateToExecution(params: UseNavigateToExecutionParams): {
  navigate: () => void;
  href: string;
} {
  const { workflowId, executionId } = params;
  const { application } = useKibana().services;

  const path = useMemo(() => getExecutionPath(workflowId, executionId), [workflowId, executionId]);

  const href = useMemo(() => application.getUrlForApp(PLUGIN_ID, { path }), [application, path]);

  const navigate = useCallback(() => {
    application.navigateToApp(PLUGIN_ID, { path });
  }, [application, path]);

  return { navigate, href };
}
