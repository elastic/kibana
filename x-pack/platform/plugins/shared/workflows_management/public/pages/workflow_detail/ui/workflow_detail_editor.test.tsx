/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { monaco } from '@kbn/code-editor';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { SkipUnsavedRunConfirmationStorageKey } from './use_run_workflow_with_confirmation';
import { WorkflowDetailEditor } from './workflow_detail_editor';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import type { RootState } from '../../../entities/workflows/store/types';
import {
  selectEditorWorkflowDefinition,
  selectFocusedStepId,
  selectFocusedTriggerId,
  selectHasChanges,
  selectIsEditorExecutionYaml,
  selectIsExecutionsTab,
  selectIsSavingYaml,
  selectIsYamlSyntaxValid,
  selectWorkflow,
  selectWorkflowId,
  selectYamlString as selectYamlStringSelector,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  _setComputedDataInternal,
  HIGHLIGHTED_STEP_TRIGGER,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import type { WorkflowVisualEditor } from '../../../features/workflow_visual_editor';
import { mockWorkflowsManagementCapabilities } from '../../../hooks/__mocks__/use_workflows_capabilities';
import { useWorkflowsExperimentalUiSetting } from '../../../hooks/use_workflows_experimental_ui_setting';
import { createMockMonacoEditor, TestWrapper } from '../../../shared/test_utils';
import type { WorkflowYAMLEditorProps } from '../../../widgets/workflow_yaml_editor/ui/workflow_yaml_editor';

// Mock hooks
const mockUseKibana = jest.fn();
const mockUseUiSetting$ = jest.fn();
const mockUseWorkflowUrlState = jest.fn();
const mockUseWorkflowActions = jest.fn();
type StateSelector = (state: RootState) => unknown;
const mockUseSelector = jest.fn<unknown, [StateSelector]>();
const mockUseParams = jest.fn();

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => mockUseKibana(),
  useUiSetting$: (key: string, defaultValue: boolean) => mockUseUiSetting$(key, defaultValue),
}));
jest.mock('../../../hooks/use_workflow_url_state', () => ({
  useWorkflowUrlState: () => mockUseWorkflowUrlState(),
}));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => mockUseParams(),
}));
jest.mock('../../../entities/workflows/model/use_workflow_actions', () => ({
  useWorkflowActions: () => mockUseWorkflowActions(),
}));
jest.mock('../../../entities/connectors/model/use_available_connectors', () => ({
  useFetchConnector: () => jest.fn(() => ({ data: undefined, isLoading: false })),
}));
jest.mock('react-redux-v7', () => ({
  ...jest.requireActual('react-redux-v7'),
  useSelector: (selector: StateSelector) => mockUseSelector(selector),
}));

// Mock lazy loaded components
const WorkflowYAMLEditorMock = ({
  highlightDiff,
  onStepRun,
  editorRef,
  onToggleEditorMode,
  onValidationPanelHeightChange,
}: Pick<
  WorkflowYAMLEditorProps,
  | 'highlightDiff'
  | 'onStepRun'
  | 'editorRef'
  | 'onToggleEditorMode'
  | 'onValidationPanelHeightChange'
>) => {
  if (editorRef) {
    // The panel only reads the caret line from the editor.
    editorRef.current = createMockMonacoEditor('', {
      getPosition: () => new monaco.Position(4, 1),
    }).editor;
  }
  return (
    <div data-test-subj="workflow-yaml-editor">
      {highlightDiff && <span data-test-subj="highlight-diff-indicator">{'Highlight Diff'}</span>}
      <button
        type="button"
        data-test-subj="workflow-toggle-editor-mode"
        onClick={() => onToggleEditorMode?.()}
      >
        {'Toggle Editor Mode'}
      </button>
      <button
        type="button"
        data-test-subj="report-validation-panel-height"
        onClick={() => onValidationPanelHeightChange?.(48)}
      >
        {'Report validation panel height'}
      </button>
      <button
        type="button"
        data-test-subj="test-step-run"
        onClick={() => onStepRun?.({ stepId: 'test-step', actionType: 'run' })}
      >
        {'Run Step'}
      </button>
    </div>
  );
};

jest.mock('../../../widgets/workflow_yaml_editor/ui/workflow_yaml_editor', () => ({
  WorkflowYAMLEditor: WorkflowYAMLEditorMock,
}));

jest.mock('../../../widgets/workflow_yaml_editor', () => ({
  WorkflowYAMLEditor: WorkflowYAMLEditorMock,
}));

jest.mock('../../../features/workflow_visual_editor', () => ({
  WorkflowVisualEditor: ({
    onStepRun,
    onRunWorkflow,
    canRunStepDirectly,
  }: Pick<
    React.ComponentProps<typeof WorkflowVisualEditor>,
    'onStepRun' | 'onRunWorkflow' | 'canRunStepDirectly'
  >) => (
    <div data-test-subj="workflow-visual-editor">
      <div data-test-subj="visual-editor-content">{'Visual Editor'}</div>
      <div data-test-subj="visual-editor-can-run-directly">
        {String(canRunStepDirectly?.('test-step'))}
      </div>
      <div data-test-subj="visual-editor-has-run-step-handler">{String(Boolean(onStepRun))}</div>
      <button
        type="button"
        data-test-subj="visual-editor-run-step-in-editor"
        onClick={() => onStepRun?.({ stepId: 'test-step', actionType: 'run', stayInEditor: true })}
      >
        {'Run step in editor'}
      </button>
      <button
        type="button"
        data-test-subj="visual-editor-run-workflow-in-editor"
        onClick={() => onRunWorkflow?.()}
      >
        {'Run workflow in editor'}
      </button>
    </div>
  ),
}));

jest.mock('../../../features/debug_graph/execution_graph', () => ({
  ExecutionGraph: () => (
    <div data-test-subj="execution-graph">
      <div data-test-subj="execution-graph-content">{'Execution Graph'}</div>
    </div>
  ),
}));

const mockUseContextOverrideData = jest.fn(
  (stepId: string): { stepContext: Record<string, unknown>; schema: Record<string, unknown> } => ({
    stepContext: { mockKey: 'mockValue' },
    schema: {},
  })
);
jest.mock('./use_context_override_data', () => ({
  useContextOverrideData: () => mockUseContextOverrideData,
}));

jest.mock('../../../hooks/use_workflows_experimental_ui_setting', () => ({
  useWorkflowsExperimentalUiSetting: jest.fn().mockReturnValue(false),
}));

jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: jest.fn(),
  preloadWorkflowGraphCanvas: jest.fn(() => Promise.resolve()),
}));

const mockUseWorkflowsCapabilities = useWorkflowsCapabilities as jest.MockedFunction<
  typeof useWorkflowsCapabilities
>;

describe('WorkflowDetailEditor', () => {
  const mockYaml =
    'version: "1"\nname: Test Workflow\ntriggers:\n  - type: manual\nsteps:\n  - type: log\n    with:\n      message: hello';

  // Named base implementation so tests can extend it without creating infinite recursion
  const baseUseSelectorImpl = (selector: StateSelector) => {
    if (selector === selectIsEditorExecutionYaml) return false;
    if (selector === selectIsExecutionsTab) return false;
    if (selector === selectWorkflow) return { managed: false };
    if (selector === selectYamlStringSelector) return mockYaml;
    if (selector === selectWorkflowId) return 'workflow-1';
    if (selector === selectFocusedStepId) return undefined;
    if (selector === selectFocusedTriggerId) return undefined;
    if (selector === selectEditorWorkflowDefinition) {
      return {
        version: '1',
        name: 'Test Workflow',
        enabled: true,
        triggers: [],
        steps: [{ name: 'test-step', type: 'test', with: {} }],
      };
    }
    return null;
  };

  const mockStore = () => {
    const store = createMockStore();
    store.dispatch(setYamlString(mockYaml));
    store.dispatch(
      _setComputedDataInternal({
        yamlString: mockYaml,
        workflowDefinition: {
          version: '1',
          name: 'Test Workflow',
          enabled: true,
          triggers: [],
          steps: [
            {
              name: 'test-step',
              type: 'test',
              with: {},
            },
          ],
        },
      })
    );
    return store;
  };

  const renderEditor = (props = {}) => {
    const store = mockStore();
    const wrapper = ({ children }: { children: React.ReactNode }) => {
      return <TestWrapper store={store}>{children}</TestWrapper>;
    };
    const result = render(<WorkflowDetailEditor {...props} />, { wrapper });
    return { ...result, store };
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockUseWorkflowsCapabilities.mockReturnValue(mockWorkflowsManagementCapabilities);
    mockUseParams.mockReturnValue({ id: 'workflow-1' });

    mockUseKibana.mockReturnValue({
      services: {
        notifications: { toasts: { addError: jest.fn() } },
      },
    });

    mockUseUiSetting$.mockImplementation((key: string, defaultValue: boolean) => {
      if (key === 'workflows:ui:executionGraph:enabled') return [false];
      return [defaultValue];
    });
    // Reset to the default (disabled) after each test that may have overridden it.
    (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(false);

    mockUseWorkflowUrlState.mockReturnValue({
      activeTab: 'workflow',
      editorView: 'yaml',
      graphDirection: 'TB',
      selectedExecutionId: null,
      selectedStepExecutionId: null,
      selectedStepId: null,
      shouldAutoResume: false,
      setActiveTab: jest.fn(),
      setEditorView: jest.fn(),
      setGraphDirection: jest.fn(),
      setSelectedExecution: jest.fn(),
      selectEditorRun: jest.fn(),
      setSelectedStepExecution: jest.fn(),
      setSelectedStep: jest.fn(),
      updateUrlState: jest.fn(),
      clearResumeParam: jest.fn(),
    });

    mockUseWorkflowActions.mockReturnValue({
      runIndividualStep: {
        mutateAsync: jest.fn().mockResolvedValue({ workflowExecutionId: 'exec-123' }),
      },
    });

    mockUseSelector.mockImplementation(baseUseSelectorImpl);
  });

  describe('rendering', () => {
    it('should render the YAML editor', async () => {
      const { findByTestId } = renderEditor();
      expect(await findByTestId('workflow-yaml-editor')).toBeInTheDocument();
    });

    it('should pass highlightDiff prop to YAML editor', () => {
      const { getByTestId } = renderEditor({ highlightDiff: true });
      expect(getByTestId('highlight-diff-indicator')).toBeInTheDocument();
    });

    it('does not show the read-only badge for editable workflows', () => {
      const { queryByTestId } = renderEditor();
      expect(queryByTestId('workflowEditorReadOnlyBadge')).not.toBeInTheDocument();
    });

    it('does not show the read-only badge on the executions tab without a selection', () => {
      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectIsExecutionsTab) return true;
        return baseUseSelectorImpl(selector);
      });

      const { queryByTestId } = renderEditor();
      expect(queryByTestId('workflowEditorReadOnlyBadge')).not.toBeInTheDocument();
    });

    it('shows the read-only badge when an execution is selected', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        ...mockUseWorkflowUrlState(),
        activeTab: 'executions',
        selectedExecutionId: 'execution-1',
        isViewingExecution: true,
      });

      const { getByTestId } = renderEditor();
      expect(getByTestId('workflowEditorReadOnlyBadge')).toHaveTextContent('Read only');
    });

    it('hides the bottom-bar actions menu on the executions tab', () => {
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
      mockUseWorkflowUrlState.mockReturnValue({
        ...mockUseWorkflowUrlState(),
        activeTab: 'executions',
        selectedExecutionId: 'execution-1',
        isViewingExecution: true,
      });

      const { queryByTestId, getByTestId } = renderEditor();

      expect(queryByTestId('workflowBottomBarActionsMenu')).not.toBeInTheDocument();
      expect(getByTestId('workflowBottomBarDocumentation')).toBeInTheDocument();
    });

    it('hides the bottom-bar actions menu in graph view, where it would drive the hidden YAML editor', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        ...mockUseWorkflowUrlState(),
        editorView: 'graph',
      });

      const { queryByTestId, getByTestId } = renderEditor();

      expect(queryByTestId('workflowBottomBarActionsMenu')).not.toBeInTheDocument();
      expect(getByTestId('workflowBottomBarDocumentation')).toBeInTheDocument();
    });

    it('shows the read-only badge for managed workflows', () => {
      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectWorkflow) return { managed: true };
        return baseUseSelectorImpl(selector);
      });

      const { getByTestId } = renderEditor();
      expect(getByTestId('workflowEditorReadOnlyBadge')).toHaveTextContent('Read only');
    });

    it('shows the read-only badge without update privileges', () => {
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canUpdateWorkflow: false,
      });

      const { getByTestId } = renderEditor();
      expect(getByTestId('workflowEditorReadOnlyBadge')).toHaveTextContent('Read only');
    });

    it('shows the read-only badge without create privileges for a new workflow', () => {
      mockUseParams.mockReturnValue({});
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canCreateWorkflow: false,
      });

      const { getByTestId } = renderEditor();
      expect(getByTestId('workflowEditorReadOnlyBadge')).toHaveTextContent('Read only');
    });
  });

  describe('configuration options', () => {
    it('should check visual editor configuration', () => {
      const { container } = renderEditor();
      expect(container).toBeTruthy();
    });

    it('should check execution graph configuration', () => {
      const { container } = renderEditor();
      expect(container).toBeTruthy();
    });
  });

  describe('graph focus when switching views', () => {
    it('highlights trigger sentinel when focusedTriggerId is set in Redux state', async () => {
      const store = mockStore();

      // Enable the visual editor so handleEditorViewChange runs the graph-focus logic.
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockImplementation(
        (settingId: string) => settingId === 'workflows:experimentalFeatures'
      );

      // Simulate cursor being inside the triggers block via Redux-derived focusedTriggerId
      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectFocusedTriggerId) return HIGHLIGHTED_STEP_TRIGGER;
        if (selector === selectFocusedStepId) return undefined;
        return baseUseSelectorImpl(selector);
      });

      const wrapper = ({ children }: { children: React.ReactNode }) => {
        return <TestWrapper store={store}>{children}</TestWrapper>;
      };
      const { findByTestId } = render(<WorkflowDetailEditor />, { wrapper });
      const toggle = await findByTestId('workflow-toggle-editor-mode');

      await act(async () => {
        toggle.click();
      });

      await waitFor(() => {
        expect(store.getState().detail.highlightedStepId).toBe(HIGHLIGHTED_STEP_TRIGGER);
      });
    });

    it('highlights step when focusedStepId is set in Redux state', async () => {
      const store = mockStore();

      (useWorkflowsExperimentalUiSetting as jest.Mock).mockImplementation(
        (settingId: string) => settingId === 'workflows:experimentalFeatures'
      );

      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectFocusedTriggerId) return undefined;
        if (selector === selectFocusedStepId) return 'test-step';
        return baseUseSelectorImpl(selector);
      });

      const wrapper = ({ children }: { children: React.ReactNode }) => {
        return <TestWrapper store={store}>{children}</TestWrapper>;
      };
      const { findByTestId } = render(<WorkflowDetailEditor />, { wrapper });
      const toggle = await findByTestId('workflow-toggle-editor-mode');

      await act(async () => {
        toggle.click();
      });

      await waitFor(() => {
        expect(store.getState().detail.highlightedStepId).toBe('test-step');
      });
    });
  });

  describe('peer rendering — item 6 (bodyOverride decoupling)', () => {
    it('renders WorkflowYAMLEditor without bodyOverride or hideEditorBody props', async () => {
      // Enable the visual editor so graph-related props could theoretically be passed
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow',
        editorView: 'yaml', // YAML view
        graphDirection: 'TB',
        selectedExecutionId: null,
        selectedStepExecutionId: null,
        selectedStepId: null,
        shouldAutoResume: false,
        setActiveTab: jest.fn(),
        setEditorView: jest.fn(),
        setGraphDirection: jest.fn(),
        setSelectedExecution: jest.fn(),
        selectEditorRun: jest.fn(),
        setSelectedStepExecution: jest.fn(),
        setSelectedStep: jest.fn(),
        updateUrlState: jest.fn(),
        clearResumeParam: jest.fn(),
      });

      const { findByTestId } = renderEditor();
      const yamlEditor = await findByTestId('workflow-yaml-editor');

      // The mock renders the YAML editor; there must be no graph nested inside it
      expect(yamlEditor.querySelector('[data-test-subj="workflow-visual-editor"]')).toBeNull();
    });

    it('renders the visual editor and read-only badge in graph view', async () => {
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow',
        editorView: 'graph', // Graph view
        graphDirection: 'TB',
        selectedExecutionId: null,
        selectedStepExecutionId: null,
        selectedStepId: null,
        shouldAutoResume: false,
        setActiveTab: jest.fn(),
        setEditorView: jest.fn(),
        setGraphDirection: jest.fn(),
        setSelectedExecution: jest.fn(),
        selectEditorRun: jest.fn(),
        setSelectedStepExecution: jest.fn(),
        setSelectedStep: jest.fn(),
        updateUrlState: jest.fn(),
        clearResumeParam: jest.fn(),
      });
      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectWorkflow) return { managed: true };
        return baseUseSelectorImpl(selector);
      });

      const { findByTestId, getByTestId } = renderEditor();
      const yamlEditor = await findByTestId('workflow-yaml-editor');
      const visualEditor = await findByTestId('workflow-visual-editor');

      // Both present in the DOM (YAML stays mounted for validation)
      expect(yamlEditor).toBeInTheDocument();
      expect(visualEditor).toBeInTheDocument();

      // Visual editor must NOT be a descendant of the YAML editor (peer rendering)
      expect(yamlEditor.contains(visualEditor)).toBe(false);
      expect(getByTestId('workflowEditorReadOnlyBadge')).toHaveTextContent('Read only');
    });
  });

  describe('step run functionality', () => {
    it('should dispatch setTestStepModalOpenStepId when step run needs modal', async () => {
      const { getByTestId, store } = renderEditor();
      const runButton = getByTestId('test-step-run');

      await act(async () => {
        runButton.click();
      });

      expect(store?.getState().detail.testStepModalOpenStepId).toBe('test-step');
    });

    it('should show toast error when immediate step run (no modal) fails', async () => {
      mockUseContextOverrideData.mockReturnValue({ stepContext: {}, schema: {} });

      const mockMutateAsync = jest.fn().mockRejectedValue(new Error('Failed to run step'));
      mockUseWorkflowActions.mockReturnValue({
        runIndividualStep: { mutateAsync: mockMutateAsync },
      });

      const { getByTestId } = renderEditor();
      const runButton = getByTestId('test-step-run');

      await act(async () => {
        runButton.click();
      });

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalled();
      });

      expect(mockUseKibana().services.notifications.toasts.addError).toHaveBeenCalledWith(
        new Error('Failed to run step'),
        { title: 'Failed to run step' }
      );
    });

    describe('Run controls in the visual editor follow the workflow permissions', () => {
      const renderGraphEditorWithWorkflow = (workflow: Record<string, unknown>) => {
        (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
        mockUseWorkflowUrlState.mockReturnValue({
          ...mockUseWorkflowUrlState(),
          editorView: 'graph',
        });
        mockUseSelector.mockImplementation((selector: StateSelector) =>
          selector === selectWorkflow ? workflow : baseUseSelectorImpl(selector)
        );
        return renderEditor();
      };

      it('hands the editor a run handler when the user may test steps', async () => {
        const { findByTestId } = renderGraphEditorWithWorkflow({
          managed: false,
          permissions: { edit: true, execute: true },
        });

        expect(await findByTestId('visual-editor-has-run-step-handler')).toHaveTextContent('true');
      });

      it.each([
        ['execute is denied on the workflow', { edit: true, execute: false }],
        [
          'edit is denied on the workflow (an executor cannot test a draft step)',
          { edit: false, execute: true },
        ],
        ['both are denied (a viewer)', { edit: false, execute: false }],
      ])('hands the editor no run handler when %s', async (_label, permissions) => {
        const { findByTestId } = renderGraphEditorWithWorkflow({ managed: false, permissions });

        expect(await findByTestId('visual-editor-has-run-step-handler')).toHaveTextContent('false');
      });

      it('hands the editor no run handler without the global execute capability', async () => {
        mockUseWorkflowsCapabilities.mockReturnValue({
          ...mockWorkflowsManagementCapabilities,
          canExecuteWorkflow: false,
        });
        const { findByTestId } = renderGraphEditorWithWorkflow({
          managed: false,
          permissions: { edit: true, execute: true },
        });

        expect(await findByTestId('visual-editor-has-run-step-handler')).toHaveTextContent('false');
      });
    });

    describe('from the graph reference tree (stayInEditor)', () => {
      const renderGraphEditor = () => {
        (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
        mockUseWorkflowUrlState.mockReturnValue({
          ...mockUseWorkflowUrlState(),
          editorView: 'graph',
          selectEditorRun: mockSelectEditorRun,
        });
        return renderEditor();
      };
      const mockSelectEditorRun = jest.fn();

      it('records a direct run instead of selecting the execution', async () => {
        mockUseContextOverrideData.mockReturnValue({ stepContext: {}, schema: {} });
        const { findByTestId, store } = renderGraphEditor();

        await act(async () => {
          (await findByTestId('visual-editor-run-step-in-editor')).click();
        });

        await waitFor(() => {
          expect(store.getState().detail.treeRuns).toEqual([
            { executionId: 'exec-123', stepId: 'test-step' },
          ]);
        });
        expect(mockSelectEditorRun).not.toHaveBeenCalled();
      });

      it('opens the step modal in stay-in-editor mode when the step needs inputs', async () => {
        mockUseContextOverrideData.mockReturnValue({
          stepContext: { steps: { a: { output: 'x' } } },
          schema: {},
        });
        const { findByTestId, store } = renderGraphEditor();

        await act(async () => {
          (await findByTestId('visual-editor-run-step-in-editor')).click();
        });

        expect(store.getState().detail.testStepModalOpenStepId).toBe('test-step');
        expect(store.getState().detail.testStepModalStayInEditor).toBe(true);
      });

      it('opens the workflow test modal in stay-in-editor mode, skipping the unsaved-changes prompt', async () => {
        const { findByTestId, store } = renderGraphEditor();

        await act(async () => {
          (await findByTestId('visual-editor-run-workflow-in-editor')).click();
        });

        expect(store.getState().detail.isTestModalOpen).toBe(true);
        expect(store.getState().detail.testModalStayInEditor).toBe(true);
      });

      it('tells the tree whether a step can run without inputs', async () => {
        mockUseContextOverrideData.mockReturnValue({ stepContext: {}, schema: {} });
        const { findByTestId } = renderGraphEditor();
        expect(await findByTestId('visual-editor-can-run-directly')).toHaveTextContent('true');
      });
    });

    it('does not run step or open modal when on the executions tab', async () => {
      // Regression: "Run step" must be a no-op on the Executions tab because
      // handleStepRun uses the editable (draft) YAML/context, which differs from
      // the execution snapshot the graph is currently showing.
      mockUseContextOverrideData.mockReturnValue({ stepContext: {}, schema: {} });

      const mockMutateAsync = jest.fn().mockResolvedValue({ workflowExecutionId: 'exec-123' });
      mockUseWorkflowActions.mockReturnValue({
        runIndividualStep: { mutateAsync: mockMutateAsync },
      });

      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectIsExecutionsTab) return true; // on the executions tab
        return baseUseSelectorImpl(selector);
      });

      const { getByTestId, store } = renderEditor();
      await act(async () => {
        getByTestId('test-step-run').click();
      });

      // Neither mutation nor modal should fire — the handler must bail out early
      expect(mockMutateAsync).not.toHaveBeenCalled();
      expect(store?.getState().detail.testStepModalOpenStepId).toBeUndefined();
    });

    it('does not run step or open modal when executeWorkflow is not granted', async () => {
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canExecuteWorkflow: false,
      });
      mockUseContextOverrideData.mockReturnValue({
        stepContext: { inputs: {} },
        schema: {},
      });

      const mockMutateAsync = jest.fn();
      mockUseWorkflowActions.mockReturnValue({
        runIndividualStep: { mutateAsync: mockMutateAsync },
      });

      const { getByTestId, store } = renderEditor();
      await act(async () => {
        getByTestId('test-step-run').click();
      });

      expect(mockMutateAsync).not.toHaveBeenCalled();
      expect(store?.getState().detail.testStepModalOpenStepId).toBeUndefined();
    });
  });

  describe('with the experimental features off', () => {
    it('keeps the floating bottom bar, with its Run button, as upstream has it', () => {
      const { getByTestId } = renderEditor();

      expect(getByTestId('workflowDetailBottomBar')).toBeInTheDocument();
      expect(getByTestId('workflowBottomBarRunButton')).toBeInTheDocument();
    });

    it('shows the graph in graph view, which the visual editor then keeps read only', async () => {
      mockUseWorkflowUrlState.mockReturnValue({
        ...mockUseWorkflowUrlState(),
        editorView: 'graph',
      });
      const { findByTestId } = renderEditor();

      expect(await findByTestId('workflow-visual-editor')).toBeInTheDocument();
    });

    it('switches to the graph from the bottom bar', () => {
      const setEditorView = jest.fn();
      mockUseWorkflowUrlState.mockReturnValue({
        ...mockUseWorkflowUrlState(),
        setEditorView,
      });
      const { getByTestId } = renderEditor();

      fireEvent.click(getByTestId('workflowEditorViewToggle-graph'));

      expect(setEditorView).toHaveBeenCalledWith('graph');
    });
  });

  describe('bottom bar placement', () => {
    const getBottomBarOffset = (getByTestId: (id: string) => HTMLElement) =>
      getComputedStyle(getByTestId('workflowDetailBottomBar')).bottom;

    it('floats above the validation panel docked under the YAML editor', () => {
      const { getByTestId } = renderEditor();
      expect(getBottomBarOffset(getByTestId)).toBe('16px');

      fireEvent.click(getByTestId('report-validation-panel-height'));

      expect(getBottomBarOffset(getByTestId)).toBe('64px');
    });

    it('ignores the validation panel height in graph view', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        ...mockUseWorkflowUrlState(),
        editorView: 'graph',
      });
      const { getByTestId } = renderEditor();

      fireEvent.click(getByTestId('report-validation-panel-height'));

      expect(getBottomBarOffset(getByTestId)).toBe('16px');
    });
  });

  describe('run workflow bottom-bar button', () => {
    const runButtonTestId = 'workflowBottomBarRunButton';

    const mockRunState = ({
      isValid = true,
      hasChanges = false,
      isSaving = false,
    }: {
      isValid?: boolean;
      hasChanges?: boolean;
      isSaving?: boolean;
    } = {}) => {
      mockUseSelector.mockImplementation((selector: StateSelector) => {
        if (selector === selectIsYamlSyntaxValid) return isValid;
        if (selector === selectHasChanges) return hasChanges;
        if (selector === selectIsSavingYaml) return isSaving;
        return baseUseSelectorImpl(selector);
      });
    };

    beforeEach(() => {
      localStorage.removeItem(SkipUnsavedRunConfirmationStorageKey);
    });

    afterEach(() => {
      localStorage.removeItem(SkipUnsavedRunConfirmationStorageKey);
    });

    it('enables the run button when the yaml syntax is valid', () => {
      mockRunState();
      const { getByTestId } = renderEditor();
      expect(getByTestId(runButtonTestId)).toBeEnabled();
    });

    it('disables the run button when the yaml has syntax errors', () => {
      mockRunState({ isValid: false });
      const { getByTestId } = renderEditor();
      expect(getByTestId(runButtonTestId)).toBeDisabled();
    });

    it('disables the run button while a save is in flight', () => {
      mockRunState({ hasChanges: true, isSaving: true });
      const { getByTestId, queryByTestId, store } = renderEditor();

      const runButton = getByTestId(runButtonTestId);
      expect(runButton).toBeDisabled();
      fireEvent.click(runButton);

      expect(queryByTestId('runWorkflowWithUnsavedChangesConfirmationModal')).toBeNull();
      expect(store.getState().detail.isTestModalOpen).toBe(false);
    });

    it('disables the run button without execute privileges', () => {
      mockRunState();
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canExecuteWorkflow: false,
      });
      const { getByTestId } = renderEditor();
      expect(getByTestId(runButtonTestId)).toBeDisabled();
    });

    it('opens the test modal directly when there are no unsaved changes', () => {
      mockRunState();
      const { getByTestId, queryByTestId, store } = renderEditor();

      fireEvent.click(getByTestId(runButtonTestId));

      expect(queryByTestId('runWorkflowWithUnsavedChangesConfirmationModal')).toBeNull();
      expect(store.getState().detail.isTestModalOpen).toBe(true);
    });

    it('asks for confirmation when running with unsaved changes', () => {
      mockRunState({ hasChanges: true });
      const { getByTestId, store } = renderEditor();

      fireEvent.click(getByTestId(runButtonTestId));

      expect(getByTestId('runWorkflowWithUnsavedChangesConfirmationModal')).toBeInTheDocument();
      expect(getByTestId('runWorkflowWithUnsavedChangesDontAskAgain')).toBeInTheDocument();
      expect(store.getState().detail.isTestModalOpen).toBe(false);
    });

    it('stores the preference when confirming with "don\'t ask again" selected', () => {
      mockRunState({ hasChanges: true });
      const { getByTestId, queryByTestId, store } = renderEditor();

      fireEvent.click(getByTestId(runButtonTestId));
      fireEvent.click(getByTestId('runWorkflowWithUnsavedChangesDontAskAgain'));
      fireEvent.click(getByTestId('confirmModalConfirmButton'));

      expect(localStorage.getItem(SkipUnsavedRunConfirmationStorageKey)).toBe('true');
      expect(queryByTestId('runWorkflowWithUnsavedChangesConfirmationModal')).toBeNull();
      expect(store.getState().detail.isTestModalOpen).toBe(true);
    });

    it('does not store the preference when cancelling the confirmation', () => {
      mockRunState({ hasChanges: true });
      const { getByTestId, queryByTestId, store } = renderEditor();

      fireEvent.click(getByTestId(runButtonTestId));
      fireEvent.click(getByTestId('runWorkflowWithUnsavedChangesDontAskAgain'));
      fireEvent.click(getByTestId('confirmModalCancelButton'));

      expect(localStorage.getItem(SkipUnsavedRunConfirmationStorageKey)).toBeNull();
      expect(queryByTestId('runWorkflowWithUnsavedChangesConfirmationModal')).toBeNull();
      expect(store.getState().detail.isTestModalOpen).toBe(false);
    });

    it('skips the confirmation when the preference is stored', () => {
      localStorage.setItem(SkipUnsavedRunConfirmationStorageKey, 'true');
      mockRunState({ hasChanges: true });
      const { getByTestId, queryByTestId, store } = renderEditor();

      fireEvent.click(getByTestId(runButtonTestId));

      expect(queryByTestId('runWorkflowWithUnsavedChangesConfirmationModal')).toBeNull();
      expect(store.getState().detail.isTestModalOpen).toBe(true);
    });
  });
});
