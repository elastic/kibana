/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  WorkflowGraphDeleteVia,
  WorkflowGraphInsertEntryPoint,
  WorkflowGraphInsertionContext,
} from '@kbn/workflows-ui';
import type { StepFieldKind } from '../../../../../../features/workflow_visual_editor/lib/step_form_schema';

export enum WorkflowVisualEditorEventTypes {
  /** The graph is shown in editable mode, once per editor session. */
  GraphEditorOpened = 'workflows_graph_editor_opened',
  /** An action was picked from the actions menu and inserted into the workflow. */
  GraphStepInserted = 'workflows_graph_step_inserted',
  /** The step or trigger panel was opened. */
  GraphStepConfigured = 'workflows_graph_step_configured',
  /** The user switched between the Form and YAML tabs of the step or trigger panel. */
  GraphStepPanelTabChanged = 'workflows_graph_step_panel_tab_changed',
  /** A panel session changed the step or trigger: one summary per session, never per keystroke. */
  GraphStepEdited = 'workflows_graph_step_edited',
  /** A step or trigger was deleted from the graph. */
  GraphStepDeleted = 'workflows_graph_step_deleted',
  /** A graph deletion was undone, from the toast or with the keyboard shortcut. */
  GraphStepDeleteUndone = 'workflows_graph_step_delete_undone',
  /** A data reference was chosen in the picker, the typeahead or the reference tree. */
  GraphDataReferenceInserted = 'workflows_graph_data_reference_inserted',
  /** The workflow settings flyout was opened for editing. */
  GraphSettingsFlyoutOpened = 'workflows_graph_settings_flyout_opened',
  /** A graph edit left the workflow YAML failing validation. Approximate: see the schema description. */
  GraphEditInvalid = 'workflows_graph_edit_invalid',
  /** A field was opened in the expanded editor instead of being edited inline. */
  GraphFieldEditorExpanded = 'workflows_graph_field_editor_expanded',
  /** A field was switched between Fixed and Data. */
  GraphFieldSourceChanged = 'workflows_graph_field_source_changed',
  /** "Create connector" was picked in a connector id field. */
  GraphConnectorCreateStarted = 'workflows_graph_connector_create_started',
  /** The connector created from a connector id field was saved and filled in. */
  GraphConnectorCreated = 'workflows_graph_connector_created',
}

/** What the user did to start an insert: the graph package defines the values, and passes them on. */
export type GraphInsertEntryPoint = WorkflowGraphInsertEntryPoint;

export type GraphInsertionMode = WorkflowGraphInsertionContext['mode'];

export type GraphDeleteVia = WorkflowGraphDeleteVia;

export type GraphDeleteUndoVia = 'toast' | 'shortcut';

export type GraphPanelTarget = 'step' | 'trigger';

export type GraphPanelTab = 'form' | 'yaml';

export type GraphPanelOrigin = 'insert' | 'edit';

export type GraphPanelEditedIn = 'form' | 'yaml' | 'both';

export type GraphDataReferenceSource = 'picker' | 'typeahead' | 'tree' | 'drag';

/** The field editor a reference went into: the field in the form, or the expanded editor. */
export type GraphEditorSurface = 'inline' | 'expanded';

export type GraphFieldSource = 'fixed' | 'data';

export type GraphDataReferenceKind =
  | 'steps'
  | 'inputs'
  | 'consts'
  | 'event'
  | 'execution'
  | 'workflow'
  | 'foreach'
  | 'variables'
  | 'other';

export type GraphEditKind = 'insert' | 'delete' | 'undo_delete';

interface GraphEventBaseParams {
  eventName: string;
  /** Undefined while the workflow is not saved yet (create route). */
  workflowId?: string;
}

export interface ReportGraphEditorOpenedParams extends GraphEventBaseParams {
  isNewWorkflow: boolean;
}

export interface ReportGraphStepInsertedParams extends GraphEventBaseParams {
  insertionMode: GraphInsertionMode;
  entryPoint: GraphInsertEntryPoint;
  /** Bucketed: built-in type id, or `elasticsearch` / `kibana` / `custom` / `connector`. */
  stepKind: string;
}

export interface ReportGraphStepConfiguredParams extends GraphEventBaseParams {
  target: GraphPanelTarget;
  /** Bucketed, see {@link ReportGraphStepInsertedParams.stepKind}. */
  stepKind: string;
  /** `insert` when the panel opened by itself after an insert, `edit` when the user opened it. */
  origin: GraphPanelOrigin;
  initialTab: GraphPanelTab;
}

export interface ReportGraphStepPanelTabChangedParams extends GraphEventBaseParams {
  target: GraphPanelTarget;
  /** The tab the user switched to. */
  tab: GraphPanelTab;
  /** The tab the user left. */
  fromTab: GraphPanelTab;
  /** Whether the step, as written, had validation problems at the switch. Steps only. */
  hadValidationErrors?: boolean;
}

export interface ReportGraphStepEditedParams extends GraphEventBaseParams {
  target: GraphPanelTarget;
  /** Bucketed, see {@link ReportGraphStepInsertedParams.stepKind}. */
  stepKind: string;
  editedIn: GraphPanelEditedIn;
  /** The tab of the first change in the session. */
  firstEditedIn: GraphPanelTab;
  /** The tab of the last change in the session. */
  lastEditedIn: GraphPanelTab;
  /** How many times the user switched between the Form and YAML tabs during the session. */
  tabSwitches: number;
  /** How many fields differ between the panel opening and closing. Absent when the YAML could not be read. */
  fieldsEdited?: number;
  /** How many optional fields were added with the form's "Add optional field". */
  optionalFieldsAdded: number;
}

export interface ReportGraphStepDeletedParams extends GraphEventBaseParams {
  target: GraphPanelTarget;
  via: GraphDeleteVia;
}

export interface ReportGraphStepDeleteUndoneParams extends GraphEventBaseParams {
  via: GraphDeleteUndoVia;
}

export interface ReportGraphDataReferenceInsertedParams extends GraphEventBaseParams {
  source: GraphDataReferenceSource;
  surface: GraphEditorSurface;
  referenceKind: GraphDataReferenceKind;
}

export interface ReportGraphFieldEditorExpandedParams extends GraphEventBaseParams {
  /** The control kind of the field, from a fixed list: text, code, key-value, list, ... Never its name. */
  fieldKind: StepFieldKind;
}

export interface ReportGraphFieldSourceChangedParams extends GraphEventBaseParams {
  to: GraphFieldSource;
  /** See {@link ReportGraphFieldEditorExpandedParams.fieldKind}. */
  fieldKind: StepFieldKind;
}

export type ReportGraphConnectorCreateStartedParams = GraphEventBaseParams;

export type ReportGraphConnectorCreatedParams = GraphEventBaseParams;

export type ReportGraphSettingsFlyoutOpenedParams = GraphEventBaseParams;

export interface ReportGraphEditInvalidParams extends GraphEventBaseParams {
  editKind: GraphEditKind;
}
