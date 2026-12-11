/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAsyncThunk } from 'redux-toolkit-v1';
import type { WorkflowsSearchParams } from '@kbn/workflows';
import { getManagedWorkflowSelectorVisibilityContext } from '@kbn/workflows';
import { getInputsFromDefinition } from '@kbn/workflows/spec/lib/field_conversion';
import { getWorkflowsCapabilities, WorkflowApi } from '@kbn/workflows-ui';
import { getReturnedOutputNames } from '../../../../../../common/lib/get_returned_output_names';
import type { WorkflowsServices } from '../../../../../types';
import type { WorkflowsResponse } from '../../../model/types';
import type { RootState } from '../../types';
import { initialWorkflowsState, setWorkflows } from '../slice';

/**
 * Maximum number of workflows to fetch for autocomplete/lookup.
 * Single fetch keeps the thunk simple; pagination could be added later if needed.
 */
const MAX_WORKFLOWS_LOOKUP_SIZE = 1000;

/**
 * The workflows the current one can call: a managed workflow can call any of them, any other
 * only unmanaged ones and the managed ones that opt in, when its user can read managed ones.
 */
const getCallableWorkflowsFilter = (
  isCurrentWorkflowManaged: boolean,
  canReadManagedWorkflow: boolean
): Pick<WorkflowsSearchParams, 'managed' | 'visibilityContext'> => {
  if (isCurrentWorkflowManaged) {
    return { managed: 'all' };
  }
  if (!canReadManagedWorkflow) {
    return { managed: 'unmanaged' };
  }
  return {
    managed: 'all',
    visibilityContext: [getManagedWorkflowSelectorVisibilityContext('workflow_execute')],
  };
};

export type LoadWorkflowsParams = void;
export type LoadWorkflowsResponse = WorkflowsResponse;

export const loadWorkflowsThunk = createAsyncThunk<
  LoadWorkflowsResponse,
  LoadWorkflowsParams,
  { state: RootState; extra: { services: WorkflowsServices } }
>(
  'detail/loadWorkflowsThunk',
  async (_, { dispatch, getState, rejectWithValue, extra: { services } }) => {
    const { http, notifications, application } = services;
    try {
      const isCurrentWorkflowManaged = getState().detail.workflow?.managed === true;
      const { canReadManagedWorkflow } = getWorkflowsCapabilities(application.capabilities);
      const api = new WorkflowApi(http);
      const response = await api.getWorkflows({
        size: MAX_WORKFLOWS_LOOKUP_SIZE,
        page: 1,
        ...getCallableWorkflowsFilter(isCurrentWorkflowManaged, canReadManagedWorkflow),
      });

      const workflowsMap: WorkflowsResponse['workflows'] = {};
      response.results.forEach((workflow) => {
        const inputsSchema = getInputsFromDefinition(workflow.definition);

        workflowsMap[workflow.id] = {
          id: workflow.id,
          name: workflow.name,
          managed: workflow.managed,
          inputsSchema,
          outputs: workflow.definition?.outputs,
          returnedOutputNames: getReturnedOutputNames(workflow.definition),
        };
      });

      const workflowsResponse: WorkflowsResponse = {
        workflows: workflowsMap,
        totalWorkflows: response.total || 0,
      };

      dispatch(setWorkflows(workflowsResponse));

      return workflowsResponse;
    } catch (error) {
      const errorMessage =
        error && typeof error === 'object' && 'body' in error
          ? (error as { body?: { message?: string } }).body?.message
          : undefined;
      const message =
        typeof errorMessage === 'string'
          ? errorMessage
          : error instanceof Error
            ? error.message
            : 'Failed to load workflows';

      notifications.toasts.addError(new Error(message), {
        title: 'Failed to load workflows',
      });
      dispatch(setWorkflows(initialWorkflowsState));
      return rejectWithValue(message);
    }
  }
);
