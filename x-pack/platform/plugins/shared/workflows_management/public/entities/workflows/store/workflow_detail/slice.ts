/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSlice } from 'redux-toolkit-v1';
import type { Action } from 'redux-toolkit-v1';
import type {
  EsWorkflow,
  WorkflowDetailDto,
  WorkflowExecutionDto,
  WorkflowStepExecutionDto,
} from '@kbn/workflows';
import { WORKFLOW_GRAPH_FOCUS_TRIGGER } from '@kbn/workflows';
import type { WorkflowsCreateRouteTemplate } from '@kbn/workflows-ui';
import { loadExecutionThunk } from './thunks/load_execution_thunk';
import type {
  ActiveTab,
  ComputedData,
  LineColumnPosition,
  TreeRun,
  WorkflowDetailState,
} from './types';
import { addLoadingStateReducers, initialLoadingState } from './utils/loading_states';
import { resolveFocusForLine } from './utils/trigger_finder';
import { getWorkflowZodSchema } from '../../../../../common/schema';
import { triggerSchemas } from '../../../../trigger_schemas';
import type { WorkflowsResponse } from '../../model/types';

/**
 * Sentinel value dispatched as `highlightedStepId` to scroll the editor to the
 * triggers section.  Shared between the execution-detail component (producer)
 * and the YAML editor (consumer).
 */
export const HIGHLIGHTED_STEP_TRIGGER = WORKFLOW_GRAPH_FOCUS_TRIGGER;

/** Cap on remembered reference-tree runs; older ones fall back to the step history. */
const MAX_TREE_RUNS = 10;

export const initialWorkflowsState: WorkflowsResponse = {
  workflows: {},
  totalWorkflows: 0,
};

// Initial state
const initialState: WorkflowDetailState = {
  yamlString: '',
  isYamlSynced: true,
  isCheckingSave: false,
  computed: undefined,
  workflow: undefined,
  execution: undefined,
  stepExecutionsTotal: 0,
  stepExecutionPages: [],
  computedExecution: undefined,
  activeTab: undefined,
  connectors: undefined,
  connectorsLoadState: { status: 'loading' },
  workflows: initialWorkflowsState,
  schema: getWorkflowZodSchema(
    {},
    triggerSchemas.getRegisteredTriggersForSchema(),
    triggerSchemas.getTriggerSchemaOptions()
  ),
  cursorPosition: undefined,
  focusedStepId: undefined,
  focusedTriggerId: undefined,
  highlightedStepId: undefined,
  breakpoints: [],
  isTestModalOpen: false,
  testStepModalOpenStepId: undefined,
  testStepModalStayInEditor: false,
  testModalStayInEditor: false,
  treeRuns: [],
  replay: undefined,
  loading: initialLoadingState,
  hasYamlSchemaValidationErrors: false,
  aiAssisted: false,
  graphEdited: false,
  yamlEdited: false,
  connectorFlyout: {
    isOpen: false,
    connectorType: undefined,
    connectorIdToEdit: undefined,
    insertPosition: undefined,
    requestId: undefined,
  },
  lastCreatedConnector: undefined,
};

// Slice
const workflowDetailSlice = createSlice({
  name: 'detail',
  initialState,
  reducers: {
    setWorkflow: (state, action: { payload: WorkflowDetailDto }) => {
      if (state.workflow?.id !== action.payload?.id) {
        // New workflow: re-arm the middleware bootstrap (the `!computed` guard needs
        // undefined) and drop cursor/focus state carried over from the previous workflow.
        state.computed = undefined;
        state.cursorPosition = undefined;
        state.focusedStepId = undefined;
        state.focusedTriggerId = undefined;
        state.breakpoints = [];
        state.treeRuns = [];
        state.graphEdited = false;
        state.yamlEdited = false;
      }
      state.workflow = action.payload;
    },
    updateWorkflow: (state, action: { payload: Partial<EsWorkflow> }) => {
      if (state.workflow) {
        Object.assign(state.workflow, action.payload);
      }
    },
    setYamlString: (state, action: { payload: string }) => {
      state.yamlString = action.payload;
    },
    /**
     * Applies a canvas edit immediately (no debounce), so gesture-driven inserts/
     * deletes repaint in one frame. The computation middleware detects this action
     * and calls `compute()` synchronously. `value` still flows through `yamlString`
     * so the Monaco editor and undo history (⌘Z) see the change.
     */
    applyYamlEdit: (state, action: { payload: string }) => {
      state.yamlString = action.payload;
    },
    /**
     * Seeds `/create` with YAML and establishes the dirtiness baseline.
     * Clears any previously loaded workflow so create never compares against it.
     */
    seedCreateYaml: (state, action: { payload: string }) => {
      state.yamlString = action.payload;
      state.baselineYaml = action.payload;
      state.workflow = undefined;
      state.computed = undefined;
      state.cursorPosition = undefined;
      state.focusedStepId = undefined;
      state.focusedTriggerId = undefined;
      state.highlightedStepId = undefined;
      // As `setWorkflow` does: runs and breakpoints belong to the workflow they were made in.
      state.breakpoints = [];
      state.treeRuns = [];
      state.aiAssisted = false;
      state.graphEdited = false;
      state.yamlEdited = false;
    },
    setIsYamlSynced: (state, action: { payload: boolean }) => {
      state.isYamlSynced = action.payload;
    },
    setIsCheckingSave: (state, action: { payload: boolean }) => {
      state.isCheckingSave = action.payload;
    },
    setCursorPosition: (state, action: { payload: LineColumnPosition }) => {
      state.cursorPosition = action.payload;
      const lookup = state.computed?.workflowLookup;
      if (!lookup) {
        state.focusedStepId = undefined;
        state.focusedTriggerId = undefined;
        return;
      }
      Object.assign(state, resolveFocusForLine(action.payload.lineNumber, lookup));
    },
    setHighlightedStepId: (state, action: { payload: { stepId: string | undefined } }) => {
      state.highlightedStepId = action.payload.stepId;
    },
    toggleBreakpoint: (state, action: { payload: string }) => {
      const stepId = action.payload;
      const idx = state.breakpoints.indexOf(stepId);
      if (idx >= 0) {
        state.breakpoints.splice(idx, 1);
      } else {
        state.breakpoints.push(stepId);
      }
    },
    setIsTestModalOpen: (state, action: { payload: boolean }) => {
      state.isTestModalOpen = action.payload;
      state.testModalStayInEditor = false;
    },
    openTestModalInEditor: (state) => {
      state.isTestModalOpen = true;
      state.testModalStayInEditor = true;
    },
    setReplayExecutionId: (
      state,
      action: { payload: { executionId: string; isTestRun: boolean } | null }
    ) => {
      if (state.replay === undefined) {
        state.replay = {};
      }
      state.replay.executionId = action.payload?.executionId;
      state.replay.isTestRun = action.payload?.isTestRun;
      state.replay.stepExecutionId = undefined; // only one replay type at a time
    },
    setReplayStepExecutionId: (state, action: { payload: string | null }) => {
      if (state.replay === undefined) {
        state.replay = {};
      }
      state.replay.stepExecutionId = action.payload ?? undefined;
      state.replay.executionId = undefined; // only one replay type at a time
      state.replay.isTestRun = undefined;
    },
    setTestStepModalOpenStepId: (state, action: { payload: string | undefined }) => {
      state.testStepModalOpenStepId = action.payload;
      state.testStepModalStayInEditor = false;
    },
    openTestStepModalInEditor: (state, action: { payload: string }) => {
      state.testStepModalOpenStepId = action.payload;
      state.testStepModalStayInEditor = true;
    },
    addTreeRun: (state, action: { payload: TreeRun }) => {
      const rest = state.treeRuns.filter((run) => run.executionId !== action.payload.executionId);
      state.treeRuns = [...rest, action.payload].slice(-MAX_TREE_RUNS);
    },
    clearReplay: (state) => {
      state.replay = undefined;
    },
    setConnectors: (state, action: { payload: WorkflowDetailState['connectors'] }) => {
      state.connectors = action.payload;
      state.connectorsLoadState = { status: 'ready' };
    },
    setWorkflows: (state, action: { payload: WorkflowDetailState['workflows'] }) => {
      state.workflows = action.payload;
    },
    setExecution: (state, action: { payload: WorkflowExecutionDto | undefined }) => {
      if (!action.payload || action.payload.id !== state.execution?.id) {
        state.stepExecutionsTotal = 0;
        state.stepExecutionPages = [];
        state.executionRequest = undefined;
        state.executionError = undefined;
      }
      state.execution = action.payload;
    },
    setStepExecutionsTotal: (state, action: { payload: number }) => {
      state.stepExecutionsTotal = action.payload;
    },
    /** Sets loaded pages and their flattened view in `execution.stepExecutions`. */
    setStepExecutionPages: (state, action: { payload: WorkflowStepExecutionDto[][] }) => {
      state.stepExecutionPages = action.payload;
      if (state.execution) {
        state.execution.stepExecutions = action.payload.flat();
      }
    },
    cancelExecutionLoading: (state, action: { payload: string }) => {
      if (state.executionRequest?.id === action.payload) {
        state.executionRequest = undefined;
      }
    },
    clearExecution: (state) => {
      state.execution = undefined;
      state.stepExecutionsTotal = 0;
      state.stepExecutionPages = [];
      state.computedExecution = undefined;
      state.executionRequest = undefined;
      state.executionError = undefined;
    },
    setActiveTab: (state, action: { payload: ActiveTab | undefined }) => {
      state.activeTab = action.payload;
    },

    setHasYamlSchemaValidationErrors: (state, action: { payload: boolean }) => {
      state.hasYamlSchemaValidationErrors = action.payload;
    },
    setAiAssisted: (state, action: { payload: boolean }) => {
      state.aiAssisted = action.payload;
    },
    /** The canvas wrote to the YAML. Feeds `editorType` on the workflow created/updated events. */
    markGraphEdited: (state) => {
      state.graphEdited = true;
    },
    /** The user typed in the YAML editor. Feeds `editorType` on the workflow created/updated events. */
    markYamlEdited: (state) => {
      state.yamlEdited = true;
    },
    /** Starts a new editing session, once the edits so far were saved and reported. */
    resetEditorEdits: (state) => {
      state.graphEdited = false;
      state.yamlEdited = false;
    },
    setRemixTemplate: (state, action: { payload: WorkflowsCreateRouteTemplate | undefined }) => {
      state.remixTemplate = action.payload;
    },

    // Connector flyout actions
    openCreateConnectorFlyout: (
      state,
      action: {
        payload: { connectorType: string; insertPosition?: LineColumnPosition; requestId?: string };
      }
    ) => {
      state.connectorFlyout = { isOpen: true, ...action.payload };
    },
    openEditConnectorFlyout: (
      state,
      action: { payload: { connectorType: string; connectorIdToEdit: string } }
    ) => {
      state.connectorFlyout = { isOpen: true, ...action.payload };
    },
    closeConnectorFlyout: (state) => {
      state.connectorFlyout = { isOpen: false }; // connectorType, connectorToEdit, insertPosition and requestId are undefined
    },
    connectorCreated: (state, action: { payload: { requestId: string; id: string } }) => {
      state.lastCreatedConnector = action.payload;
    },
    clearCreatedConnector: (state) => {
      state.lastCreatedConnector = undefined;
    },

    // Internal actions - these are not for components usage
    _setComputedDataInternal: (state, action: { payload: ComputedData }) => {
      state.computed = action.payload;
      // Recalculate focused step/trigger now that workflowLookup may have changed.
      // This handles the case where the cursor was positioned before the
      // debounced YAML computation completed.
      const lookup = action.payload.workflowLookup;
      if (state.cursorPosition && lookup) {
        Object.assign(state, resolveFocusForLine(state.cursorPosition.lineNumber, lookup));
      }
    },
    _clearComputedData: (state) => {
      // Not `undefined`, which re-arms the middleware bootstrap (see `setWorkflow`).
      state.computed = { yamlString: undefined };
      state.focusedStepId = undefined;
      state.focusedTriggerId = undefined;
    },
    _setGeneratedSchemaInternal: (state, action: { payload: WorkflowDetailState['schema'] }) => {
      state.schema = action.payload;
    },
    _setComputedExecution: (state, action: { payload: ComputedData }) => {
      state.computedExecution = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(loadExecutionThunk.pending, (state, { meta }) => {
      if (state.execution?.id !== meta.arg.id) {
        state.execution = undefined;
        state.stepExecutionPages = [];
        state.stepExecutionsTotal = 0;
        state.computedExecution = undefined;
      }
      state.executionRequest = {
        id: meta.arg.id,
        requestId: meta.requestId,
        loadMore: meta.arg.loadMore ?? false,
      };
      // Keep an ongoing failure streak for the same execution so polling can back off and toast once.
      if (state.executionError?.id !== meta.arg.id) {
        state.executionError = undefined;
      }
    });
    builder.addCase(loadExecutionThunk.fulfilled, (state, { meta, payload }) => {
      if (state.executionRequest?.requestId !== meta.requestId) {
        return;
      }
      state.execution = payload.execution;
      state.stepExecutionPages = payload.stepExecutionPages;
      state.stepExecutionsTotal = payload.stepExecutionsTotal;
      state.computedExecution = payload.computedExecution;
      state.executionRequest = undefined;
      state.executionError = undefined;
    });
    builder.addCase(loadExecutionThunk.rejected, (state, { meta, payload }) => {
      if (state.executionRequest?.requestId !== meta.requestId) {
        return;
      }
      state.executionRequest = undefined;
      if (!meta.aborted && !meta.arg.loadMore) {
        const previousFailureCount =
          state.executionError?.id === meta.arg.id ? state.executionError.failureCount : 0;
        state.executionError = {
          id: meta.arg.id,
          message: payload?.message ?? 'Failed to load execution',
          isNotFound: payload?.isNotFound ?? false,
          failureCount: previousFailureCount + 1,
        };
      }
    });
    addLoadingStateReducers(builder);
    builder.addMatcher(
      (action: Action): action is Action => action.type === 'detail/loadConnectorsThunk/pending',
      (state) => {
        state.connectorsLoadState = { status: 'loading' };
      }
    );
    builder.addMatcher(
      (action: Action): action is Action => action.type === 'detail/loadConnectorsThunk/fulfilled',
      (state) => {
        state.connectorsLoadState = { status: 'ready' };
      }
    );
    builder.addMatcher(
      (action: Action): action is Action & { payload?: unknown } =>
        action.type === 'detail/loadConnectorsThunk/rejected',
      (state, action) => {
        state.connectorsLoadState = {
          status: 'failed',
          error: typeof action.payload === 'string' ? action.payload : 'Failed to load connectors',
        };
      }
    );
  },
});

// Export the reducer
export const workflowDetailReducer = workflowDetailSlice.reducer;

export const {
  // Public action creators
  setWorkflow,
  updateWorkflow,
  setYamlString,
  applyYamlEdit,
  seedCreateYaml,
  setIsYamlSynced,
  setIsCheckingSave,
  setCursorPosition,
  setHighlightedStepId,
  toggleBreakpoint,
  setIsTestModalOpen,
  openTestModalInEditor,
  setReplayExecutionId,
  setReplayStepExecutionId,
  setTestStepModalOpenStepId,
  openTestStepModalInEditor,
  addTreeRun,
  clearReplay,
  setConnectors,
  setWorkflows,
  setExecution,
  setStepExecutionsTotal,
  setStepExecutionPages,
  clearExecution,
  cancelExecutionLoading,
  setActiveTab,
  setHasYamlSchemaValidationErrors,
  setAiAssisted,
  markGraphEdited,
  markYamlEdited,
  resetEditorEdits,
  setRemixTemplate,
  openCreateConnectorFlyout,
  openEditConnectorFlyout,
  closeConnectorFlyout,
  connectorCreated,
  clearCreatedConnector,

  // Internal action creators for middleware use only
  _setComputedDataInternal,
  _clearComputedData,
  _setGeneratedSchemaInternal,
  _setComputedExecution,
} = workflowDetailSlice.actions;

// Ignore these non-serializable fields in the state
export const ignoredPaths: Array<string | RegExp> = [
  /detail\.computed\.*/, // All computed data is not serializable
  /detail\.computedExecution\.*/, // All computed execution data is not serializable
  'detail.schema', // Zod schema is not serializable
  'detail.workflow.definition', // WorkflowYaml definition schema is not serializable
  'detail.execution.definition', // WorkflowYaml definition schema is not serializable
];
// Ignore these specific action types that contain non-serializable data
export const ignoredActions: Array<string> = [
  'detail/_setComputedDataInternal',
  'detail/_setGeneratedSchemaInternal',
  'detail/_setComputedExecution',
  'detail/loadExecutionThunk/fulfilled',
];
