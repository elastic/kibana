/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useCallback, useContext, useMemo } from 'react';
import { useSelector } from 'react-redux-v7';
import type {
  GraphDataReferenceSource,
  GraphDeleteUndoVia,
  GraphDeleteVia,
  GraphEditKind,
  GraphEditorSurface,
  GraphFieldSource,
  GraphInsertEntryPoint,
  GraphInsertionMode,
  GraphPanelEditedIn,
  GraphPanelOrigin,
  GraphPanelTab,
  GraphPanelTarget,
} from '../../../common/lib/telemetry/events/workflows/visual_editor/types';
import { WorkflowVisualEditorEventTypes } from '../../../common/lib/telemetry/events/workflows/visual_editor/types';
import { bucketReferenceKind } from '../../../common/lib/telemetry/utils/bucket_reference_kind';
import { bucketStepKind } from '../../../common/lib/telemetry/utils/bucket_step_kind';
import { selectWorkflowId } from '../../../entities/workflows/store/workflow_detail/selectors';
import { useKibana } from '../../../hooks/use_kibana';
import { useTelemetry } from '../../../hooks/use_telemetry';
import { triggerSchemas } from '../../../trigger_schemas';
import type { StepFieldKind } from '../lib/step_form_schema';

/**
 * What the graph editor reports. Callers hand over domain values (a step type, a reference path);
 * the reporter buckets them, so a step name, a connector id or a reference never reaches an event.
 */
export interface GraphTelemetry {
  reportEditorOpened: (params: { isNewWorkflow: boolean }) => void;
  reportStepInserted: (params: {
    insertionMode: GraphInsertionMode;
    entryPoint: GraphInsertEntryPoint;
    type: string;
  }) => void;
  reportStepConfigured: (params: {
    target: GraphPanelTarget;
    type: string;
    origin: GraphPanelOrigin;
    initialTab: GraphPanelTab;
  }) => void;
  reportPanelTabChanged: (params: {
    target: GraphPanelTarget;
    tab: GraphPanelTab;
    fromTab: GraphPanelTab;
    hadValidationErrors?: boolean;
  }) => void;
  reportStepEdited: (params: {
    target: GraphPanelTarget;
    type: string;
    editedIn: GraphPanelEditedIn;
    firstEditedIn: GraphPanelTab;
    lastEditedIn: GraphPanelTab;
    tabSwitches: number;
    fieldsEdited?: number;
    optionalFieldsAdded: number;
  }) => void;
  reportStepDeleted: (params: { target: GraphPanelTarget; via: GraphDeleteVia }) => void;
  reportStepDeleteUndone: (params: { via: GraphDeleteUndoVia }) => void;
  reportDataReferenceInserted: (params: {
    source: GraphDataReferenceSource;
    surface: GraphEditorSurface;
    path: string;
  }) => void;
  reportEditInvalid: (params: { editKind: GraphEditKind }) => void;
  /** `fieldKind` is the form control kind, never a field name. */
  reportFieldEditorExpanded: (params: { fieldKind: StepFieldKind }) => void;
  reportFieldSourceChanged: (params: { to: GraphFieldSource; fieldKind: StepFieldKind }) => void;
  reportConnectorCreateStarted: () => void;
  reportConnectorCreated: () => void;
}

const noop = () => {};

/** What an editor that cannot edit (read-only, or rendered outside the graph editor) reports: nothing. */
export const NO_OP_GRAPH_TELEMETRY: GraphTelemetry = {
  reportEditorOpened: noop,
  reportStepInserted: noop,
  reportStepConfigured: noop,
  reportPanelTabChanged: noop,
  reportStepEdited: noop,
  reportStepDeleted: noop,
  reportStepDeleteUndone: noop,
  reportDataReferenceInserted: noop,
  reportEditInvalid: noop,
  reportFieldEditorExpanded: noop,
  reportFieldSourceChanged: noop,
  reportConnectorCreateStarted: noop,
  reportConnectorCreated: noop,
};

const GraphTelemetryContext = createContext<GraphTelemetry>(NO_OP_GRAPH_TELEMETRY);

export const GraphTelemetryProvider = GraphTelemetryContext.Provider;

/** The reporter of the graph editor this is rendered in. It reports nothing outside one. */
export const useGraphTelemetry = (): GraphTelemetry => useContext(GraphTelemetryContext);

/** Builds the reporter the graph editor provides, for the workflow that is open. */
export const useGraphTelemetryReporter = (): GraphTelemetry => {
  const telemetry = useTelemetry();
  const workflowId = useSelector(selectWorkflowId);
  const workflowsExtensions = useKibana().services.workflowsExtensions;

  // A type another plugin registered, as a step or as a trigger: reported as `custom`, never by id.
  const isCustomType = useCallback(
    (type: string) =>
      Boolean(workflowsExtensions?.getStepDefinition(type)) ||
      triggerSchemas.isRegisteredTriggerId(type),
    [workflowsExtensions]
  );

  return useMemo<GraphTelemetry>(
    () => ({
      reportEditorOpened: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphEditorOpened, {
          workflowId,
          ...params,
        }),
      reportStepInserted: ({ type, ...params }) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepInserted, {
          workflowId,
          ...params,
          stepKind: bucketStepKind(type, isCustomType),
        }),
      reportStepConfigured: ({ type, ...params }) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepConfigured, {
          workflowId,
          ...params,
          stepKind: bucketStepKind(type, isCustomType),
        }),
      reportPanelTabChanged: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepPanelTabChanged, {
          workflowId,
          ...params,
        }),
      reportStepEdited: ({ type, ...params }) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepEdited, {
          workflowId,
          ...params,
          stepKind: bucketStepKind(type, isCustomType),
        }),
      reportStepDeleted: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepDeleted, {
          workflowId,
          ...params,
        }),
      reportStepDeleteUndone: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone, {
          workflowId,
          ...params,
        }),
      reportDataReferenceInserted: ({ path, ...params }) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphDataReferenceInserted, {
          workflowId,
          ...params,
          referenceKind: bucketReferenceKind(path),
        }),
      reportEditInvalid: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphEditInvalid, {
          workflowId,
          ...params,
        }),
      reportFieldEditorExpanded: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphFieldEditorExpanded, {
          workflowId,
          ...params,
        }),
      reportFieldSourceChanged: (params) =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphFieldSourceChanged, {
          workflowId,
          ...params,
        }),
      reportConnectorCreateStarted: () =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphConnectorCreateStarted, {
          workflowId,
        }),
      reportConnectorCreated: () =>
        telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphConnectorCreated, {
          workflowId,
        }),
    }),
    [telemetry, workflowId, isCustomType]
  );
};
