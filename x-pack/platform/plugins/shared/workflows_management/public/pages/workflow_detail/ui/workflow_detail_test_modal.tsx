/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux-v7';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useRunWorkflow, useTestWorkflow, useWorkflowsCapabilities } from '@kbn/workflows-ui';
import {
  selectBreakpoints,
  selectEditorYaml,
  selectIsTestModalOpen,
  selectReplayExecutionId,
  selectReplayIsTestRun,
  selectTestModalStayInEditor,
  selectWorkflow,
  selectWorkflowDefinition,
  selectWorkflowId,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  addTreeRun,
  clearReplay,
  setIsTestModalOpen,
} from '../../../entities/workflows/store/workflow_detail/slice';
import {
  type TestWorkflowParams,
  testWorkflowThunk,
} from '../../../entities/workflows/store/workflow_detail/thunks/test_workflow_thunk';
import type { WorkflowTriggerTab } from '../../../features/run_workflow/ui/types';
import { WorkflowExecuteModal } from '../../../features/run_workflow/ui/workflow_execute_modal';
import { useAsyncThunk } from '../../../hooks/use_async_thunk';
import { useKibana } from '../../../hooks/use_kibana';
import { useWorkflowUrlState } from '../../../hooks/use_workflow_url_state';

// A new run can take a few seconds to show up in the usage search.
const QUOTA_REFRESH_DELAY_MS = 6_000;

export const WorkflowDetailTestModal = () => {
  const dispatch = useDispatch();
  const queryClient = useQueryClient();
  const { notifications } = useKibana().services;
  const { canExecuteWorkflow: hasExecutePrivilege } = useWorkflowsCapabilities();
  const workflow = useSelector(selectWorkflow);
  const canExecuteWorkflow = hasExecutePrivilege && workflow?.permissions?.execute !== false;
  // Debug runs of a saved workflow require edit access.
  const canDebugWorkflow = workflow?.permissions?.edit !== false;

  const { setSelectedExecution, selectEditorRun } = useWorkflowUrlState();

  const isTestModalOpen = useSelector(selectIsTestModalOpen);
  const stayInEditor = useSelector(selectTestModalStayInEditor);
  const replayExecutionId = useSelector(selectReplayExecutionId);
  const replayIsTestRun = useSelector(selectReplayIsTestRun);
  const definition = useSelector(selectWorkflowDefinition);
  const workflowId = useSelector(selectWorkflowId);
  const yamlString = useSelector(selectEditorYaml);
  const draftYaml = useSelector(selectYamlString);
  const breakpoints = useSelector(selectBreakpoints);

  const testWorkflow = useAsyncThunk(testWorkflowThunk);
  const { mutateAsync: runWorkflow } = useRunWorkflow();
  const { mutateAsync: testSavedWorkflow } = useTestWorkflow();
  const isReplay = Boolean(replayExecutionId);
  // Stored with the replay id at click time. The page store is empty until the
  // execution loads, which is after a no-input workflow auto-submits.
  const isProductionReplay = isReplay && !replayIsTestRun;

  const handleRunWorkflow = useCallback(
    async (
      inputs: Record<string, unknown>,
      triggerTab?: WorkflowTriggerTab,
      debug?: TestWorkflowParams['debug']
    ) => {
      if (isReplay) {
        if (!workflowId) {
          const missingIdError = new Error(
            i18n.translate('workflows.detail.testModal.reRunMissingWorkflowId', {
              defaultMessage: 'Workflow id is missing',
            })
          );
          notifications.toasts.addError(missingIdError, {
            title: i18n.translate('workflows.detail.testModal.reRunFailed', {
              defaultMessage: 'Failed to re-run workflow',
            }),
            toastLifeTimeMs: 5000,
          });
          throw missingIdError;
        }

        try {
          // Debug availability and breakpoints come from the editor draft, so a debug run executes it too.
          const isTestRun = replayIsTestRun || debug;
          const result = isTestRun
            ? await testSavedWorkflow({
                workflowId,
                inputs,
                debug,
                workflowYaml: debug ? draftYaml : undefined,
              })
            : await runWorkflow({ id: workflowId, inputs });
          if (!isTestRun) {
            setTimeout(
              () =>
                queryClient.invalidateQueries({ queryKey: ['workflows', workflowId, 'quotas'] }),
              QUOTA_REFRESH_DELAY_MS
            );
          }
          if (result?.workflowExecutionId) {
            setSelectedExecution(result.workflowExecutionId);
          }
        } catch (error) {
          notifications.toasts.addError(error as Error, {
            title: i18n.translate('workflows.detail.testModal.reRunFailed', {
              defaultMessage: 'Failed to re-run workflow',
            }),
            toastLifeTimeMs: 5000,
          });
          throw error;
        }
        return;
      }

      const executionId = await testWorkflow({ inputs, triggerTab, debug });

      if (executionId) {
        if (stayInEditor) {
          dispatch(addTreeRun({ executionId: executionId.workflowExecutionId }));
        } else {
          selectEditorRun(executionId.workflowExecutionId);
        }
      }
    },
    [
      draftYaml,
      isReplay,
      stayInEditor,
      dispatch,
      notifications.toasts,
      queryClient,
      replayIsTestRun,
      runWorkflow,
      setSelectedExecution,
      selectEditorRun,
      testSavedWorkflow,
      testWorkflow,
      workflowId,
    ]
  );

  const handleDebugWorkflow = useCallback(
    (inputs: Record<string, unknown>, triggerTab?: WorkflowTriggerTab) =>
      handleRunWorkflow(inputs, triggerTab, { enabled: true, breakpoints }),
    [handleRunWorkflow, breakpoints]
  );

  const closeModal = useCallback(() => {
    dispatch(setIsTestModalOpen(false));
    dispatch(clearReplay());
  }, [dispatch]);

  useEffect(() => {
    if (!isTestModalOpen) {
      return;
    }

    if (!canExecuteWorkflow) {
      notifications.toasts.addWarning(
        i18n.translate('workflows.detail.testModal.warningNoPermissions', {
          defaultMessage: 'You do not have permission to run workflows.',
        }),
        { toastLifeTimeMs: 3000 }
      );
      closeModal();
      return;
    }

    if (!definition && !yamlString) {
      return;
    }

    if (!definition) {
      notifications.toasts.addWarning(
        i18n.translate('workflows.detail.testModal.warningInvalidDefinition', {
          defaultMessage: 'Please fix the errors to run the workflow.',
        }),
        { toastLifeTimeMs: 3000 }
      );
      closeModal();
    }
  }, [
    closeModal,
    canExecuteWorkflow,
    definition,
    isTestModalOpen,
    notifications.toasts,
    yamlString,
  ]);

  if (!isTestModalOpen || !definition || !canExecuteWorkflow) {
    return null;
  }

  return (
    <WorkflowExecuteModal
      isTestRun={!isProductionReplay}
      definition={definition}
      workflowId={workflowId}
      yamlString={yamlString}
      onClose={closeModal}
      onSubmit={handleRunWorkflow}
      onDebugSubmit={canDebugWorkflow ? handleDebugWorkflow : undefined}
      hasBreakpoints={breakpoints.length > 0}
      initialExecutionId={replayExecutionId ?? undefined}
    />
  );
};
