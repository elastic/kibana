/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useParams, useRouteMatch } from 'react-router-dom';
import { getExecutionPath } from './use_navigate_to_execution';
import { PLUGIN_ID } from '../../../common';
import { useKibana } from '../use_kibana';
import { useWorkflowUrlState } from '../use_workflow_url_state';

export interface ExecutionNavigationTarget {
  workflowId: string;
  executionId: string;
}

export const EXECUTIONS_PAGE_PATH = '/executions';

/**
 * Opens another execution without leaving the current page when it can show it: the executions
 * page shows any run, a workflow page only runs of its own workflow.
 */
export const useExecutionNavigation = (): {
  navigate: (target: ExecutionNavigationTarget) => void;
} => {
  const { application } = useKibana().services;
  const isExecutionsPage = useRouteMatch(EXECUTIONS_PAGE_PATH) !== null;
  const { id: routeWorkflowId } = useParams<{ id?: string }>();
  const { setSelectedExecution } = useWorkflowUrlState();

  const navigate = useCallback(
    ({ workflowId, executionId }: ExecutionNavigationTarget) => {
      if (isExecutionsPage || routeWorkflowId === workflowId) {
        setSelectedExecution(executionId);
        return;
      }
      application.navigateToApp(PLUGIN_ID, { path: getExecutionPath(workflowId, executionId) });
    },
    [application, isExecutionsPage, routeWorkflowId, setSelectedExecution]
  );

  return { navigate };
};
