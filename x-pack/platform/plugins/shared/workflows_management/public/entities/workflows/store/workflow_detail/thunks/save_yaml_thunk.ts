/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAsyncThunk } from 'redux-toolkit-v1';
import { i18n } from '@kbn/i18n';
import { WorkflowApi } from '@kbn/workflows-ui';
import { loadWorkflowThunk } from './load_workflow_thunk';
import { PLUGIN_ID } from '../../../../../../common';
import { WorkflowsBaseTelemetry } from '../../../../../common/service/telemetry';
import {
  acceptAllActiveProposals,
  carryConversationToWorkflow,
  isSidebarOpen,
  requestSidebarRestore,
} from '../../../../../features/ai_integration';
import { queryClient } from '../../../../../shared/lib/query_client';
import type { WorkflowsServices } from '../../../../../types';
import type { RootState } from '../../types';
import {
  selectAiAssisted,
  selectRemixTemplate,
  selectWorkflow,
  selectWorkflowDefinition,
  selectWorkflowId,
  selectYamlString,
} from '../selectors';
import { setRemixTemplate, setWorkflow, setYamlString } from '../slice';

/**
 * Without params, saves the current draft of the open workflow. With them, saves `yamlString` to
 * `id`, and saves nothing if another workflow has been opened since.
 */
export type SaveYamlParams = void | { id: string | undefined; yamlString: string };
export type SaveYamlResponse = void;

export const saveYamlThunk = createAsyncThunk<
  SaveYamlResponse,
  SaveYamlParams,
  { state: RootState; extra: { services: WorkflowsServices } }
>(
  'detail/saveYamlThunk',
  async (params, { getState, dispatch, rejectWithValue, extra: { services } }) => {
    if (params && selectWorkflowId(getState()) !== params.id) {
      return rejectWithValue('Another workflow was opened before saving');
    }
    const { http, notifications, application } = services;
    const workflowApi = new WorkflowApi(http);

    // Initialize telemetry
    const workflowsManagement = services.workflowsManagement;

    // Always create telemetry instance - use real service if available, otherwise no-op
    const telemetry = workflowsManagement?.telemetry
      ? new WorkflowsBaseTelemetry(workflowsManagement.telemetry)
      : new WorkflowsBaseTelemetry({
          reportEvent: () => {
            // No-op if telemetry service is not available
          },
        });

    const isAiAssisted = selectAiAssisted(getState());

    // Save implicitly accepts any pending AI diff decorations. Dispatch the
    // post-accept YAML into Redux explicitly — the Monaco→Redux sync is
    // debounced and may not have flushed by the read below.
    const postAcceptYaml = acceptAllActiveProposals();
    if (postAcceptYaml != null) {
      dispatch(setYamlString(postAcceptYaml));
    }

    try {
      const state = getState();
      const yamlString = params ? params.yamlString : selectYamlString(state);
      const workflowDefinition = selectWorkflowDefinition(state);
      const id = selectWorkflowId(state);

      if (!yamlString) {
        return rejectWithValue('No YAML content to save');
      }

      let savedAsValid: boolean;
      let savedValidationErrorCount: number | undefined;
      if (id) {
        const { valid, validationErrors } = await workflowApi.updateWorkflow(id, {
          yaml: yamlString,
        });
        savedAsValid = valid;
        savedValidationErrorCount = validationErrors.length;

        // Get original workflow state for comparison
        const originalWorkflow = selectWorkflow(state);

        // Report telemetry for workflow update
        // The telemetry service automatically determines editorType ('yaml' when yaml is in update)
        telemetry.reportWorkflowUpdated({
          workflowId: id,
          workflowUpdate: { yaml: yamlString },
          workflowDefinition: workflowDefinition || undefined,
          originalWorkflow: originalWorkflow?.definition || undefined,
          hasValidationErrors: !valid,
          validationErrorCount: validationErrors.length,
          isBulkAction: false,
          error: undefined,
          origin: 'workflow_detail',
          aiAssisted: isAiAssisted,
          templateOrigin: originalWorkflow,
        });

        // For consistency, dispatch the loadWorkflow thunk to update the workflow in the store to the latest version from the API
        await dispatch(loadWorkflowThunk({ id }));
        // Queries under the workflow's key, such as the page status, depend on the saved YAML.
        queryClient.invalidateQueries({ queryKey: ['workflows', id] });
      } else {
        // A draft seeded by "Remix with AI" is saved through the library, which
        // records the template it started from.
        const remixTemplate = selectRemixTemplate(state);
        const workflow = remixTemplate
          ? await workflowApi.createWorkflowFromTemplateRemix({
              yaml: yamlString,
              template: remixTemplate,
            })
          : await workflowApi.createWorkflow({ yaml: yamlString });
        savedAsValid = workflow.valid;
        dispatch(setRemixTemplate(undefined));

        // Report telemetry for workflow creation
        // Use workflow.definition from the created workflow if available, otherwise fall back to workflowDefinition from state
        telemetry.reportWorkflowCreated({
          workflowId: workflow.id,
          workflowDefinition: workflow.definition || workflowDefinition || undefined,
          error: undefined,
          editorType: 'yaml', // Saving YAML always comes from YAML editor
          origin: 'workflow_detail',
          aiAssisted: isAiAssisted,
          templateOrigin: workflow,
        });

        // Migrate the create-session chat onto the saved workflow's tag
        // BEFORE `dispatch(setWorkflow)` — the resulting re-render of the
        // agent-builder integration would otherwise race the consume.
        carryConversationToWorkflow(workflow.id);

        // If the sidebar was open at save time, ask the destination editor
        // to re-open it — the `navigateToApp` below remounts the app.
        if (isSidebarOpen()) {
          requestSidebarRestore(workflow.id);
        }

        // Update the workflow in the store
        dispatch(setWorkflow(workflow));

        // Invalidate relevant queries to refresh the UI
        queryClient.invalidateQueries({ queryKey: ['workflows'] });
        queryClient.invalidateQueries({ queryKey: ['workflows', id] });

        // Navigate to the workflow detail page
        application.navigateToApp(PLUGIN_ID, { path: workflow.id });
      }
      if (savedAsValid) {
        notifications.toasts.addSuccess(
          i18n.translate('workflows.detail.saveYaml.success', {
            defaultMessage: 'Workflow saved',
          }),
          { toastLifeTimeMs: 2000 }
        );
      } else {
        notifications.toasts.addWarning({
          title: i18n.translate('workflows.detail.saveYaml.savedWithValidationErrors', {
            defaultMessage: 'Workflow saved with validation errors',
          }),
          text: savedValidationErrorCount
            ? i18n.translate('workflows.detail.saveYaml.validationErrorCount', {
                defaultMessage:
                  '{count, plural, one {# validation error. Fix it to run the workflow.} other {# validation errors. Fix them to run the workflow.}}',
                values: { count: savedValidationErrorCount },
              })
            : undefined,
        });
      }
    } catch (error) {
      // Extract error message from HTTP error body if available
      const errorMessage = error.body?.message || error.message || 'Failed to save workflow';
      const errorObj = error instanceof Error ? error : new Error(errorMessage);

      const errorState = getState();
      const errorWorkflowDefinition = selectWorkflowDefinition(errorState);
      const errorYamlString = selectYamlString(errorState);
      const errorOriginalWorkflow = selectWorkflow(errorState);
      const errorId = selectWorkflowId(errorState);

      // Report telemetry for failed operation
      if (errorId) {
        telemetry.reportWorkflowUpdated({
          workflowId: errorId,
          workflowUpdate: { yaml: errorYamlString },
          workflowDefinition: errorWorkflowDefinition || undefined,
          originalWorkflow: errorOriginalWorkflow?.definition || undefined,
          hasValidationErrors: false,
          validationErrorCount: 0,
          isBulkAction: false,
          error: errorObj,
          origin: 'workflow_detail',
          aiAssisted: isAiAssisted,
          templateOrigin: errorOriginalWorkflow,
        });
      } else {
        telemetry.reportWorkflowCreated({
          workflowDefinition: errorWorkflowDefinition || undefined,
          error: errorObj,
          origin: 'workflow_detail',
          aiAssisted: isAiAssisted,
        });
      }

      notifications.toasts.addError(new Error(errorMessage), {
        title: i18n.translate('workflows.detail.saveYaml.error', {
          defaultMessage: 'Failed to save workflow',
        }),
      });
      return rejectWithValue(errorMessage);
    }
  }
);
