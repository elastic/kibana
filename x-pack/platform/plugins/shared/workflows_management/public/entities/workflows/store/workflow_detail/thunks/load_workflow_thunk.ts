/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAsyncThunk } from 'redux-toolkit-v1';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import type { WorkflowDetailDto } from '@kbn/workflows';
import { WorkflowApi } from '@kbn/workflows-ui';
import { loadWorkflowsThunk } from './load_workflows_thunk';
import type { WorkflowsServices } from '../../../../../types';
import type { RootState } from '../../types';
import { setPendingAccess, setWorkflow, setYamlString } from '../slice';

export interface LoadWorkflowParams {
  id: string;
}

export type LoadWorkflowResponse = WorkflowDetailDto;

export const loadWorkflowThunk = createAsyncThunk<
  LoadWorkflowResponse,
  LoadWorkflowParams,
  { state: RootState; extra: { services: WorkflowsServices } }
>(
  'detail/loadWorkflowThunk',
  async ({ id }, { dispatch, rejectWithValue, extra: { services } }) => {
    const { http, notifications } = services;
    const api = new WorkflowApi(http);
    try {
      const response = await api.getWorkflow(id);
      dispatch(setPendingAccess(undefined));
      dispatch(setWorkflow(response));
      dispatch(setYamlString(response.yaml));
      dispatch(loadWorkflowsThunk());

      return response;
    } catch (error) {
      if (isHttpFetchError(error) && error.response?.status === 404) {
        services.workflowsManagement.recentlyViewed.remove(id);
      }
      // Extract error message from HTTP error body if available
      const errorMessage = error.body?.message || error.message || 'Failed to load workflow';

      notifications.toasts.addError(errorMessage, {
        title: i18n.translate('workflows.detail.loadWorkflow.error', {
          defaultMessage: 'Failed to load workflow',
        }),
      });
      return rejectWithValue(error);
    }
  }
);
