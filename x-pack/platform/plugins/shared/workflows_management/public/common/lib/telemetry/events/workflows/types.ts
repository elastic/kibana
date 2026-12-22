/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@kbn/core/public';
import type {
  ReportWorkflowAiChatOpenedParams,
  ReportWorkflowAiProposalReceivedParams,
  ReportWorkflowAiProposalResolvedParams,
  ReportWorkflowAiSessionCompletedParams,
  WorkflowAiChatEventTypes,
} from './ai_chat/types';
import type {
  ReportWorkflowExecutionsCancelledActionParams,
  ReportWorkflowRunCancelledActionParams,
  ReportWorkflowRunInitiatedActionParams,
  ReportWorkflowRunResumedActionParams,
  ReportWorkflowStepTestRunInitiatedActionParams,
  ReportWorkflowTestRunInitiatedActionParams,
  WorkflowExecutionEventTypes,
} from './execution/types';
import type {
  ReportWorkflowExportedActionParams,
  ReportWorkflowImportedActionParams,
  WorkflowImportExportEventTypes,
} from './import_export/types';
import type {
  ReportWorkflowClonedActionParams,
  ReportWorkflowCreatedActionParams,
  ReportWorkflowDeletedActionParams,
  ReportWorkflowEnabledStateChangedActionParams,
  ReportWorkflowUpdatedActionParams,
  WorkflowLifecycleEventTypes,
} from './lifecycle/types';
import type {
  ReportWorkflowAccessDeniedLicenseActionParams,
  ReportWorkflowAccessDeniedPrivilegesActionParams,
  ReportWorkflowAccessDeniedServerlessTierActionParams,
  ReportWorkflowCreateOpenedActionParams,
  ReportWorkflowDetailViewedActionParams,
  ReportWorkflowExecutionsDetailOpenedActionParams,
  ReportWorkflowExecutionsFilterAppliedActionParams,
  ReportWorkflowExecutionsOpenInEditorClickedActionParams,
  ReportWorkflowExecutionsPageViewedActionParams,
  ReportWorkflowExecutionsSearchUsedActionParams,
  ReportWorkflowExecutionsStepExpandedActionParams,
  ReportWorkflowListViewedActionParams,
  WorkflowUIEventTypes,
} from './ui/types';
import type {
  ReportWorkflowValidationErrorActionParams,
  WorkflowValidationEventTypes,
} from './validation/types';
import type {
  ReportGraphConnectorCreatedParams,
  ReportGraphConnectorCreateStartedParams,
  ReportGraphDataReferenceInsertedParams,
  ReportGraphEditInvalidParams,
  ReportGraphEditorOpenedParams,
  ReportGraphFieldEditorExpandedParams,
  ReportGraphFieldSourceChangedParams,
  ReportGraphSettingsFlyoutOpenedParams,
  ReportGraphStepConfiguredParams,
  ReportGraphStepDeletedParams,
  ReportGraphStepDeleteUndoneParams,
  ReportGraphStepEditedParams,
  ReportGraphStepInsertedParams,
  ReportGraphStepPanelTabChangedParams,
  WorkflowVisualEditorEventTypes,
} from './visual_editor/types';

/**
 * Base parameters for all workflow telemetry events that represent user actions/requests.
 * These events track both successful and failed attempts, as the outcome is determined
 * by the server response.
 */
export interface BaseResultActionParams {
  /**
   * Indicates whether the action succeeded or failed.
   * 'success' means the server request completed successfully.
   * 'failed' means the server request failed (validation error, network error, etc.).
   */
  result: 'success' | 'failed';
  /**
   * Error message if the action failed. Only present when result is 'failed'.
   */
  errorMessage?: string;
  /**
   * Origin of the action: 'workflow_list' or 'workflow_detail'
   */
  origin?: WorkflowTelemetryOrigin;
}

/**
 * Editor context for events that occur from the workflow detail page.
 * This helps track which editor interface users prefer when performing actions.
 */
export type WorkflowEditorType = 'yaml' | 'visual' | 'both' | 'execution_graph' | 'ui';

/**
 * Origin of the telemetry event - indicates where the action was initiated from.
 */
export type WorkflowTelemetryOrigin = 'workflow_list' | 'workflow_detail';

/**
 * Base parameters for events that can include editor context.
 * Only include editorType when the action originates from the workflow detail page.
 */
export interface BaseEditorContextParams {
  /**
   * The editor type(s) visible/active when the action was performed.
   * - 'yaml': Only YAML editor was visible, or update came from YAML editor
   * - 'visual': Only visual editor was visible
   * - 'both': Both YAML and visual editors were visible
   * - 'execution_graph': Execution graph was visible
   * - 'ui': Update came from UI elements (buttons, toggles, etc.) rather than editors
   * - undefined: Action did not originate from workflow detail page (e.g., from list page, API, etc.)
   */
  editorType?: WorkflowEditorType;
}

export interface WorkflowsTelemetryEventsMap {
  [WorkflowLifecycleEventTypes.WorkflowCreated]: ReportWorkflowCreatedActionParams;
  [WorkflowLifecycleEventTypes.WorkflowUpdated]: ReportWorkflowUpdatedActionParams;
  [WorkflowLifecycleEventTypes.WorkflowDeleted]: ReportWorkflowDeletedActionParams;
  [WorkflowLifecycleEventTypes.WorkflowCloned]: ReportWorkflowClonedActionParams;
  [WorkflowLifecycleEventTypes.WorkflowEnabledStateChanged]: ReportWorkflowEnabledStateChangedActionParams;
  [WorkflowValidationEventTypes.WorkflowValidationError]: ReportWorkflowValidationErrorActionParams;
  [WorkflowExecutionEventTypes.WorkflowTestRunInitiated]: ReportWorkflowTestRunInitiatedActionParams;
  [WorkflowExecutionEventTypes.WorkflowStepTestRunInitiated]: ReportWorkflowStepTestRunInitiatedActionParams;
  [WorkflowExecutionEventTypes.WorkflowRunInitiated]: ReportWorkflowRunInitiatedActionParams;
  [WorkflowExecutionEventTypes.WorkflowRunCancelled]: ReportWorkflowRunCancelledActionParams;
  [WorkflowExecutionEventTypes.WorkflowExecutionsCancelled]: ReportWorkflowExecutionsCancelledActionParams;
  [WorkflowExecutionEventTypes.WorkflowRunResumed]: ReportWorkflowRunResumedActionParams;
  [WorkflowUIEventTypes.WorkflowListViewed]: ReportWorkflowListViewedActionParams;
  [WorkflowUIEventTypes.WorkflowDetailViewed]: ReportWorkflowDetailViewedActionParams;
  [WorkflowUIEventTypes.WorkflowCreateOpened]: ReportWorkflowCreateOpenedActionParams;
  [WorkflowUIEventTypes.WorkflowAccessDeniedPrivileges]: ReportWorkflowAccessDeniedPrivilegesActionParams;
  [WorkflowUIEventTypes.WorkflowAccessDeniedLicense]: ReportWorkflowAccessDeniedLicenseActionParams;
  [WorkflowUIEventTypes.WorkflowAccessDeniedServerlessTier]: ReportWorkflowAccessDeniedServerlessTierActionParams;
  [WorkflowUIEventTypes.WorkflowExecutionsPageViewed]: ReportWorkflowExecutionsPageViewedActionParams;
  [WorkflowUIEventTypes.WorkflowExecutionsFilterApplied]: ReportWorkflowExecutionsFilterAppliedActionParams;
  [WorkflowUIEventTypes.WorkflowExecutionsSearchUsed]: ReportWorkflowExecutionsSearchUsedActionParams;
  [WorkflowUIEventTypes.WorkflowExecutionsDetailOpened]: ReportWorkflowExecutionsDetailOpenedActionParams;
  [WorkflowUIEventTypes.WorkflowExecutionsStepExpanded]: ReportWorkflowExecutionsStepExpandedActionParams;
  [WorkflowUIEventTypes.WorkflowExecutionsOpenInEditorClicked]: ReportWorkflowExecutionsOpenInEditorClickedActionParams;
  [WorkflowImportExportEventTypes.WorkflowExported]: ReportWorkflowExportedActionParams;
  [WorkflowImportExportEventTypes.WorkflowImported]: ReportWorkflowImportedActionParams;
  [WorkflowAiChatEventTypes.WorkflowAiChatOpened]: ReportWorkflowAiChatOpenedParams;
  [WorkflowAiChatEventTypes.WorkflowAiProposalReceived]: ReportWorkflowAiProposalReceivedParams;
  [WorkflowAiChatEventTypes.WorkflowAiProposalResolved]: ReportWorkflowAiProposalResolvedParams;
  [WorkflowAiChatEventTypes.WorkflowAiSessionCompleted]: ReportWorkflowAiSessionCompletedParams;
  [WorkflowVisualEditorEventTypes.GraphEditorOpened]: ReportGraphEditorOpenedParams;
  [WorkflowVisualEditorEventTypes.GraphStepInserted]: ReportGraphStepInsertedParams;
  [WorkflowVisualEditorEventTypes.GraphStepConfigured]: ReportGraphStepConfiguredParams;
  [WorkflowVisualEditorEventTypes.GraphStepPanelTabChanged]: ReportGraphStepPanelTabChangedParams;
  [WorkflowVisualEditorEventTypes.GraphStepEdited]: ReportGraphStepEditedParams;
  [WorkflowVisualEditorEventTypes.GraphStepDeleted]: ReportGraphStepDeletedParams;
  [WorkflowVisualEditorEventTypes.GraphStepDeleteUndone]: ReportGraphStepDeleteUndoneParams;
  [WorkflowVisualEditorEventTypes.GraphDataReferenceInserted]: ReportGraphDataReferenceInsertedParams;
  [WorkflowVisualEditorEventTypes.GraphSettingsFlyoutOpened]: ReportGraphSettingsFlyoutOpenedParams;
  [WorkflowVisualEditorEventTypes.GraphEditInvalid]: ReportGraphEditInvalidParams;
  [WorkflowVisualEditorEventTypes.GraphFieldEditorExpanded]: ReportGraphFieldEditorExpandedParams;
  [WorkflowVisualEditorEventTypes.GraphFieldSourceChanged]: ReportGraphFieldSourceChangedParams;
  [WorkflowVisualEditorEventTypes.GraphConnectorCreateStarted]: ReportGraphConnectorCreateStartedParams;
  [WorkflowVisualEditorEventTypes.GraphConnectorCreated]: ReportGraphConnectorCreatedParams;
}

export type AllWorkflowEventTypes =
  | WorkflowLifecycleEventTypes
  | WorkflowValidationEventTypes
  | WorkflowExecutionEventTypes
  | WorkflowUIEventTypes
  | WorkflowImportExportEventTypes
  | WorkflowAiChatEventTypes
  | WorkflowVisualEditorEventTypes;

export interface WorkflowsTelemetryEvent {
  eventType: AllWorkflowEventTypes;
  schema: RootSchema<WorkflowsTelemetryEventsMap[AllWorkflowEventTypes]>;
}
