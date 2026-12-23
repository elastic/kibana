/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSelector } from 'redux-toolkit-v1';
import type { WorkflowsCreateRouteTemplate } from '@kbn/workflows-ui';
import {
  isSameOutsideStructure,
  isStructurallyEmptyWorkflowYaml,
} from './utils/is_structurally_empty_workflow_yaml';
import { getOmittedStepExecutionsCount } from '../../../../../common';
import type { WorkflowEditorType } from '../../../../common/lib/telemetry/events/workflows/types';
import {
  buildStepDurations,
  EMPTY_STEP_DURATIONS,
} from '../../../../shared/lib/build_step_durations';
import type { RootState } from '../types';

// Selectors

// Base selectors - these are simple property accessors that don't need memoization
export const selectDetail = (state: RootState) => state.detail;
export const selectYamlComputed = (state: RootState) => state.detail.computed;

// Exported memoized selectors for final properties
export const selectWorkflow = createSelector(selectDetail, (detail) => detail.workflow);
export const selectYamlString = createSelector(selectDetail, (detail) => detail.yamlString);

export const selectWorkflowId = createSelector(selectWorkflow, (workflow) => workflow?.id);
export const selectIsEnabled = createSelector(selectWorkflow, (workflow) => !!workflow?.enabled);
export const selectWorkflowName = createSelector(selectWorkflow, (workflow) => workflow?.name);
export const selectWorkflowTags = createSelector(
  selectWorkflow,
  (workflow) => workflow?.tags ?? []
);

/** The baseline only changes when a create session is seeded, so it is classified once, not on every edit. */
const selectIsBaselineStructurallyEmpty = createSelector(
  [(state: RootState) => state.detail.baselineYaml],
  (baselineYaml) => baselineYaml !== undefined && isStructurallyEmptyWorkflowYaml(baselineYaml)
);

/**
 * Document dirtiness for leave-confirm + header badge.
 * Saved workflows: YAML differs from last saved. Never-saved: differs from create
 * baseline (or, while none was seeded, always), except an empty scaffold (no triggers/steps) that is structurally empty again with
 * everything else unchanged stays clean — visual add-then-delete drops keys and would otherwise
 * false-positive vs the scaffold. Editing the name, description, consts or outputs is still a
 * change, and so is emptying a scaffold that had steps (a remix).
 */
export const selectHasChanges = createSelector(
  [
    (state: RootState) => state.detail.workflow?.yaml,
    (state: RootState) => state.detail.yamlString,
    (state: RootState) => state.detail.baselineYaml,
    selectIsBaselineStructurallyEmpty,
  ],
  (savedYaml, yamlString, baselineYaml, isBaselineEmpty) => {
    if (savedYaml != null || baselineYaml === undefined) {
      return yamlString !== savedYaml;
    }
    if (yamlString === baselineYaml) {
      return false;
    }
    // Only a scaffold that was empty to begin with can come back to "unchanged" by emptying it.
    return !(
      isBaselineEmpty &&
      isStructurallyEmptyWorkflowYaml(yamlString) &&
      isSameOutsideStructure(yamlString, baselineYaml)
    );
  }
);

export const selectIsYamlSynced = createSelector(selectDetail, (detail) => detail.isYamlSynced);

export const selectYamlDocument = createSelector(
  selectYamlComputed,
  (computed) => computed?.yamlDocument
);

export const selectYamlLineCounter = createSelector(
  selectYamlComputed,
  (computed) => computed?.yamlLineCounter
);

export const selectWorkflowGraph = createSelector(
  selectYamlComputed,
  (computed) => computed?.workflowGraph
);

export const selectWorkflowDefinition = createSelector(
  selectYamlComputed,
  (computed) => computed?.workflowDefinition
);

export const selectGraphBuildError = createSelector(
  selectYamlComputed,
  (computed) => computed?.graphBuildError
);

// Only checks if the current workflow yaml can be parsed, does not check the schema, only the yaml syntax
export const selectIsYamlSyntaxValid = createSelector(selectYamlDocument, (yamlDoc): boolean =>
  Boolean(yamlDoc && yamlDoc.errors.length === 0)
);

// Checks whether validation errors (from strict schema + custom validations) are present
export const selectHasYamlSchemaValidationErrors = createSelector(
  selectDetail,
  (detail): boolean => detail.hasYamlSchemaValidationErrors
);

/** The editor the edits since the last save were made in, or undefined when there were none. */
export const selectEditedEditorType = (
  state: RootState
): Extract<WorkflowEditorType, 'visual' | 'yaml' | 'both'> | undefined => {
  const { graphEdited, yamlEdited } = state.detail;
  if (graphEdited && yamlEdited) return 'both';
  if (graphEdited) return 'visual';
  if (yamlEdited) return 'yaml';
  return undefined;
};

export const selectAiAssisted = createSelector(
  selectDetail,
  (detail): boolean => detail.aiAssisted
);

export const selectRemixTemplate = createSelector(
  selectDetail,
  (detail): WorkflowsCreateRouteTemplate | undefined => detail.remixTemplate
);

export const selectFocusedStepId = createSelector(selectDetail, (detail) => detail.focusedStepId);

export const selectFocusedTriggerId = createSelector(
  selectDetail,
  (detail) => detail.focusedTriggerId
);

export const selectHighlightedStepId = createSelector(
  selectDetail,
  (detail) => detail.highlightedStepId
);

export const selectIsTestModalOpen = createSelector(
  selectDetail,
  (detail) => detail.isTestModalOpen
);

export const selectReplayExecutionId = createSelector(
  selectDetail,
  (detail) => detail.replay?.executionId ?? null
);

export const selectReplayIsTestRun = createSelector(
  selectDetail,
  (detail) => detail.replay?.isTestRun === true
);

export const selectReplayStepExecutionId = createSelector(
  selectDetail,
  (detail) => detail.replay?.stepExecutionId ?? null
);

export const selectTestStepModalOpenStepId = createSelector(
  selectDetail,
  (detail) => detail.testStepModalOpenStepId ?? undefined
);

export const selectTestStepModalStayInEditor = createSelector(
  selectDetail,
  (detail) => detail.testStepModalStayInEditor
);

export const selectTestModalStayInEditor = createSelector(
  selectDetail,
  (detail) => detail.testModalStayInEditor
);

export const selectTreeRuns = createSelector(selectDetail, (detail) => detail.treeRuns);

export const selectIsSavingYaml = createSelector(
  selectDetail,
  (detail) => detail.loading.isSavingYaml
);

/** Whether a save is being checked or stored; another save can't start until it ends. */
export const selectIsSaveInProgress = createSelector(
  selectDetail,
  (detail) => detail.isCheckingSave || detail.loading.isSavingYaml
);

export const selectConnectors = createSelector(selectDetail, (detail) => detail.connectors);
export const selectConnectorsLoadState = createSelector(
  selectDetail,
  (detail) => detail.connectorsLoadState
);
export const selectWorkflows = createSelector(selectDetail, (detail) => detail.workflows);
export const selectSchema = createSelector(selectDetail, (detail) => detail.schema);

export const selectActiveTab = createSelector(selectDetail, (detail) => detail.activeTab);
export const selectExecution = createSelector(selectDetail, (detail) => detail.execution);
export const selectExecutionRequest = (state: RootState) => state.detail.executionRequest;
export const selectExecutionError = (state: RootState) => state.detail.executionError;
export const selectStepExecutionsTotal = createSelector(
  selectDetail,
  (detail) => detail.stepExecutionsTotal
);
export const selectStepExecutionPages = createSelector(
  selectDetail,
  (detail) => detail.stepExecutionPages
);
export const selectStepExecutions = createSelector(
  selectExecution,
  (execution) => execution?.stepExecutions
);

export const selectIsExecutionsTab = createSelector(
  selectActiveTab,
  (activeTab): activeTab is 'executions' => activeTab === 'executions'
);
export const selectIsWorkflowTab = createSelector(
  selectActiveTab,
  (activeTab): activeTab is 'workflow' => activeTab === 'workflow'
);

/**
 * Editor selectors
 * These selectors are used to get the correct data for the editor based on the active tab (current workflow or previous execution).
 */

export const selectIsEditorExecutionYaml = createSelector(
  selectIsExecutionsTab,
  selectExecution,
  (isExecutionsTab, execution) => Boolean(isExecutionsTab && execution?.yaml)
);

export const selectEditorYaml = createSelector(
  selectIsEditorExecutionYaml,
  selectExecution,
  selectYamlString,
  (isExecutionYamlForEditor, execution, yamlString) => {
    if (isExecutionYamlForEditor) {
      return execution?.yaml ?? ''; // Will always be defined if isExecutionYaml is true
    }
    return yamlString;
  }
);
export const selectEditorComputed = createSelector(
  selectIsEditorExecutionYaml,
  selectDetail,
  (isExecutionYamlForEditor, detailState) => {
    if (isExecutionYamlForEditor) {
      return detailState.computedExecution;
    }
    return detailState.computed;
  }
);

export const selectEditorYamlDocument = createSelector(
  selectEditorComputed,
  (computed) => computed?.yamlDocument
);

export const selectEditorWorkflowLookup = createSelector(
  selectEditorComputed,
  (computed) => computed?.workflowLookup
);

/** Breakpoints on steps of the current workflow (not an execution snapshot), so renamed or deleted steps drop out. */
export const selectBreakpoints = createSelector(
  (state: RootState) => state.detail.breakpoints,
  (state: RootState) => state.detail.computed?.workflowLookup,
  (breakpoints, workflowLookup) => {
    const existing = breakpoints.filter((stepId) => workflowLookup?.steps[stepId]);
    return existing.length === breakpoints.length ? breakpoints : existing;
  }
);

export const selectEditorFocusedStepInfo = createSelector(
  selectFocusedStepId,
  selectEditorWorkflowLookup,
  (focusedStepId, workflowLookup) =>
    focusedStepId && workflowLookup ? workflowLookup.steps[focusedStepId] : undefined
);

export const selectEditorFocusedTriggerInfo = createSelector(
  selectFocusedTriggerId,
  selectEditorWorkflowLookup,
  (focusedTriggerId, workflowLookup) => {
    if (!focusedTriggerId || !workflowLookup) return undefined;
    const { triggersLineStart, triggersLineEnd } = workflowLookup;
    if (triggersLineStart == null || triggersLineEnd == null) return undefined;
    return { lineStart: triggersLineStart, lineEnd: triggersLineEnd };
  }
);

export const selectEditorWorkflowGraph = createSelector(
  selectEditorComputed,
  (computed) => computed?.workflowGraph
);

export const selectEditorWorkflowDefinition = createSelector(
  selectEditorComputed,
  (computed) => computed?.workflowDefinition
);

export const selectEditorYamlLineCounter = createSelector(
  selectEditorComputed,
  (computed) => computed?.yamlLineCounter
);

/**
 * True when the YAML currently shown in the editor is the exact snapshot the loaded execution ran.
 * Used by duration-chip decorations to verify that line numbers from the execution's computed
 * lookup align with the editor content.
 *
 * Covers both tabs:
 * - Executions tab: `selectEditorYaml` returns `execution.yaml` by construction → always true.
 * - Workflow tab after a test run: true while the draft still matches what ran; false the moment the
 *   user makes an edit — at which point chips would be mispositioned anyway.
 *
 * `isYamlSynced` is false from the first keystroke, while the editor's debounced `setYamlString`
 * has not reached the store yet, so chips disappear without waiting for that debounce.
 */
export const selectIsEditorYamlExecutionSnapshot = createSelector(
  selectEditorYaml,
  selectExecution,
  selectIsYamlSynced,
  (editorYaml, execution, isYamlSynced) =>
    isYamlSynced && execution?.yaml != null && editorYaml === execution.yaml
);

/**
 * Step executions the server reported but the detail view has not loaded (see the truncation
 * callout). Step durations only aggregate the loaded ones, so repeated-step figures undercount
 * while this is above 0.
 */
export const selectOmittedStepExecutionsCount = createSelector(
  selectStepExecutionsTotal,
  selectStepExecutionPages,
  (total, pages) => getOmittedStepExecutionsCount(total, pages.length)
);

/**
 * Per-step duration map, populated whenever an execution is loaded in the store.
 * Covers both the old sidebar (workflow tab + execution open) and the executions tab.
 * Uses the same allow-list as the flyout tree so numbers always agree.
 * Aggregates only the loaded step executions; see `selectOmittedStepExecutionsCount`.
 */
export const selectStepDurations = createSelector(
  selectStepExecutions,
  selectEditorWorkflowLookup,
  (stepExecutions, lookup) =>
    stepExecutions?.length && lookup
      ? buildStepDurations(stepExecutions, lookup.steps)
      : EMPTY_STEP_DURATIONS
);

/**
 * Denominator for the hotspot colour ratio: the execution's total duration in ms.
 * Returns 0 while the run is still in flight (duration is null), which suppresses all colour.
 */
export const selectStepDurationDenominator = createSelector(selectExecution, (execution) =>
  typeof execution?.duration === 'number' && execution.duration > 0 ? execution.duration : 0
);

export const selectConnectorFlyout = createSelector(
  selectDetail,
  (detail) => detail.connectorFlyout
);
export const selectIsConnectorFlyoutOpen = createSelector(
  selectConnectorFlyout,
  (flyout) => flyout.isOpen
);
export const selectConnectorFlyoutType = createSelector(
  selectConnectorFlyout,
  (flyout) => flyout.connectorType
);
export const selectConnectorFlyoutConnectorToEdit = createSelector(
  selectConnectorFlyout,
  (flyout) => flyout.connectorIdToEdit
);
export const selectConnectorFlyoutInsertPosition = createSelector(
  selectConnectorFlyout,
  (flyout) => flyout.insertPosition
);
export const selectConnectorFlyoutRequestId = createSelector(
  selectConnectorFlyout,
  (flyout) => flyout.requestId
);
export const selectLastCreatedConnector = createSelector(
  selectDetail,
  (detail) => detail.lastCreatedConnector
);
