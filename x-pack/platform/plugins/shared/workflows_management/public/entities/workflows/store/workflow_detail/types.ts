/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type YAML from 'yaml';
import type { LineCounter } from 'yaml';
import type {
  WorkflowDetailDto,
  WorkflowExecutionDto,
  WorkflowStepExecutionDto,
  WorkflowYaml,
} from '@kbn/workflows';
import type { WorkflowGraph } from '@kbn/workflows/graph';
import type { WorkflowsCreateRouteTemplate } from '@kbn/workflows-ui';
import type { WorkflowLookup } from './utils/build_workflow_lookup';
import type { LoadingStates } from './utils/loading_states';
import type { WorkflowZodSchemaType } from '../../../../../common/schema';
import type { ConnectorsResponse } from '../../../connectors/model/types';
import type { WorkflowsResponse } from '../../model/types';

export type ConnectorsLoadState =
  | { status: 'loading' }
  | { status: 'ready' }
  | { status: 'failed'; error: string };

export interface TreeRun {
  readonly executionId: string;
  /** Set for a single-step run; unset for a full-workflow run. */
  readonly stepId?: string;
}

export interface WorkflowDetailState {
  /** The yaml string used by the workflow yaml editor */
  yamlString: string;
  /**
   * Baseline YAML for never-saved workflows (create seed / remix scaffold).
   * Dirtiness compares `yamlString` to `workflow.yaml` when persisted, otherwise
   * to this baseline — so empty create and unedited remix start clean. Absent until
   * `seedCreateYaml` sets it; without it, a never-saved workflow always counts as changed.
   */
  baselineYaml?: string;
  /**
   * Whether the YAML editor's internal value is synced with the Redux store.
   * When false, there are pending debounced changes that haven't been dispatched yet.
   * The save button should be disabled when this is false to prevent saving stale data.
   */
  isYamlSynced: boolean;
  /** Whether a save is being checked for what it breaks, before `loading.isSavingYaml` takes over. */
  isCheckingSave: boolean;
  /** The persisted workflow detail data */
  workflow?: WorkflowDetailDto;
  /** The computed data derived from the workflow yaml string, it is updated by the workflowComputationMiddleware */
  computed?: ComputedData;
  /** The currently selected execution (when viewing executions tab) */
  execution?: WorkflowExecutionDto;
  executionRequest?: { id: string; requestId: string; loadMore: boolean };
  /** Set while loading `id` keeps failing; `failureCount` is the length of the current streak. */
  executionError?: { id: string; message: string; isNotFound: boolean; failureCount: number };
  /** `total` from the paginated execution-steps list; used for the truncation callout. */
  stepExecutionsTotal: number;
  /**
   * Step executions loaded so far, one entry per fetched page of
   * WORKFLOW_EXECUTION_STEPS_UI_PAGE_SIZE. `execution.stepExecutions` is the flattened view.
   */
  stepExecutionPages: WorkflowStepExecutionDto[][];
  /** The computed data derived from the selected execution, it is updated by the loadExecutionThunk */
  computedExecution?: ComputedData;
  /** The active tab (workflow or executions) */
  activeTab?: ActiveTab;
  /** The last known cursor position in the YAML editor (1-based line and column) */
  cursorPosition?: LineColumnPosition;
  /** The step id that is focused in the workflow yaml editor */
  focusedStepId?: string;
  /**
   * Set when the cursor is inside the triggers block (holds `HIGHLIGHTED_STEP_TRIGGER`).
   * At most one of `focusedStepId` / `focusedTriggerId` is non-null at any time.
   */
  focusedTriggerId?: string;
  /** The step id that is highlighted in the workflow yaml editor */
  highlightedStepId?: string;
  /** Step IDs with active debugger breakpoints */
  breakpoints: string[];
  /** The modal to test the workflow is open */
  isTestModalOpen: boolean;
  /** When set, Test Step modal is open for this step id (undefined = closed) */
  testStepModalOpenStepId?: string;
  /** The open Test Step modal was started from the field-editor reference tree: stay in the editor after submit */
  testStepModalStayInEditor: boolean;
  /** The open Test Workflow modal was started from the field-editor reference tree: stay in the editor after submit */
  testModalStayInEditor: boolean;
  /** Runs started from the field-editor reference tree, newest last. `stepId` is unset for a full run. */
  treeRuns: TreeRun[];
  /** Replay context: workflow-level (executionId) or step-level (stepExecutionId) for pre-selection in modals */
  replay?: {
    executionId?: string;
    stepExecutionId?: string;
    isTestRun?: boolean;
  };
  /** The connectors data */
  connectors?: ConnectorsResponse;
  /** Whether connector metadata is available for connector-dependent validation. */
  connectorsLoadState: ConnectorsLoadState;
  /** The workflows data for lookup by ID (always present, empty if not loaded yet) */
  workflows: WorkflowsResponse;
  /** The schema for the workflow, depends on the connectors available */
  schema: WorkflowZodSchemaType;
  /** Loading states for async operations */
  loading: LoadingStates;
  /** Whether the editor has validation errors (strict schema + custom validations) */
  hasYamlSchemaValidationErrors: boolean;
  /** Whether the user has accepted at least one AI proposal in the current editing session */
  aiAssisted: boolean;
  /** Whether the canvas wrote to the YAML since the workflow was loaded or last saved */
  graphEdited: boolean;
  /** Whether the user typed in the YAML editor since the workflow was loaded or last saved */
  yamlEdited: boolean;
  /** Template a new workflow was remixed from ("Remix with AI"); saving records it as the template origin */
  remixTemplate?: WorkflowsCreateRouteTemplate;
  /** Connector flyout state */
  connectorFlyout: {
    isOpen: boolean;
    connectorType?: string;
    connectorIdToEdit?: string;
    /** Position in Monaco editor where the flyout was opened from (for inserting connector ID) */
    insertPosition?: LineColumnPosition;
    /** Set when a form field opened the flyout: the new connector's id is handed back under it. */
    requestId?: string;
  };
  /**
   * The connector created for a form field (see `connectorFlyout.requestId`), until that field has
   * taken it. It outlives the flyout, which closes right after creating.
   */
  lastCreatedConnector?: { requestId: string; id: string };
}

export type ActiveTab = 'workflow' | 'executions';

export interface ComputedData {
  /** YAML source used to derive the rest of this snapshot. */
  yamlString: string | undefined;
  yamlDocument?: YAML.Document; // This will be handled specially for serialization
  yamlLineCounter?: LineCounter;
  workflowLookup?: WorkflowLookup;
  workflowGraph?: WorkflowGraph; // This will be handled specially for serialization
  workflowDefinition?: WorkflowYaml | null;
  /**
   * Set when the workflow definition parsed but compiling it into an execution
   * graph failed (e.g. an unsupported construct inside a parallel branch).
   * Graph-dependent computation is skipped (`workflowGraph` is undefined) but
   * the rest of the computed data stays intact so YAML-only validators keep
   * working and the editor can surface a precise, step-anchored error instead
   * of a generic "document not loaded" message.
   */
  graphBuildError?: GraphBuildErrorInfo;
}

/** Serializable details of a graph-build failure (see {@link ComputedData}). */
export interface GraphBuildErrorInfo {
  message: string;
  /** Step id (workflow `name`) the error relates to, when the builder knew it. */
  stepId?: string;
}

/**
 * Position in a text document (1-based line and column, matching Monaco editor).
 */
export interface LineColumnPosition {
  lineNumber: number;
  column: number;
}
