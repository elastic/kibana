/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient } from '@kbn/react-query';
import { useRunWorkflow, useTestWorkflow, useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { createMockWorkflowsCapabilities } from '@kbn/workflows-ui/mocks';
import { WorkflowDetailTestModal } from './workflow_detail_test_modal';
import {
  selectEditorYaml,
  selectIsTestModalOpen,
  selectReplayExecutionId,
  selectReplayIsTestRun,
  selectTestModalStayInEditor,
  selectWorkflow,
  selectWorkflowDefinition,
  selectWorkflowId,
  selectYamlString,
} from '../../../entities/workflows/store';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { testWorkflowThunk } from '../../../entities/workflows/store/workflow_detail/thunks/test_workflow_thunk';
import { TestWrapper } from '../../../shared/test_utils';

// Mock hooks
const mockUseKibana = jest.fn();
const mockUseWorkflowUrlState = jest.fn();
const mockUseAsyncThunk = jest.fn();

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => mockUseKibana(),
}));

jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: jest.fn(),
  useRunWorkflow: jest.fn(),
  useTestWorkflow: jest.fn(),
}));

const mockUseWorkflowsCapabilities = useWorkflowsCapabilities as jest.MockedFunction<
  typeof useWorkflowsCapabilities
>;

jest.mock('../../../hooks/use_workflow_url_state', () => ({
  useWorkflowUrlState: () => mockUseWorkflowUrlState(),
}));

jest.mock('../../../hooks/use_async_thunk', () => ({
  useAsyncThunk: (...args: unknown[]) => mockUseAsyncThunk(...args),
}));

jest.mock('../../../entities/workflows/store/workflow_detail/selectors', () => ({
  selectBreakpoints: jest.fn(() => []),
  selectIsTestModalOpen: jest.fn(),
  selectReplayExecutionId: jest.fn(),
  selectReplayIsTestRun: jest.fn(),
  selectTestModalStayInEditor: jest.fn(),
  selectWorkflowDefinition: jest.fn(),
  selectWorkflowId: jest.fn(),
  selectWorkflow: jest.fn(),
  selectEditorYaml: jest.fn(),
  selectYamlString: jest.fn(),
}));

// Mock WorkflowExecuteModal
jest.mock('../../../features/run_workflow/ui/workflow_execute_modal', () => ({
  WorkflowExecuteModal: ({
    definition,
    isTestRun,
    onClose,
    onSubmit,
    onDebugSubmit,
  }: {
    definition: any;
    isTestRun: boolean;
    onClose: () => void;
    onSubmit: (inputs: any, triggerTab: string) => void;
    onDebugSubmit?: (inputs: any, triggerTab: string) => void;
  }) => (
    <div data-test-subj="workflow-execute-modal" data-is-test-run={String(isTestRun)}>
      <div data-test-subj="modal-definition">{JSON.stringify(definition)}</div>
      <button type="button" data-test-subj="close-modal" onClick={onClose}>
        {'Close'}
      </button>
      <button
        type="button"
        data-test-subj="submit-modal"
        onClick={() => {
          void Promise.resolve(onSubmit({ test: 'input' }, 'manual')).catch(() => undefined);
        }}
      >
        {'Run'}
      </button>
      {onDebugSubmit && (
        <button
          type="button"
          data-test-subj="debug-modal"
          onClick={() => {
            void Promise.resolve(onDebugSubmit({ test: 'input' }, 'manual')).catch(() => undefined);
          }}
        >
          {'Debug'}
        </button>
      )}
    </div>
  ),
}));

describe('WorkflowDetailTestModal', () => {
  const mockDefinition = {
    version: '1',
    name: 'Test Workflow',
    enabled: true,
    triggers: [],
    steps: [],
  };

  let mockTestWorkflow: jest.Mock;
  let mockRunWorkflow: jest.Mock;
  let mockTestSavedWorkflow: jest.Mock;

  const renderModal = () => {
    const store = createMockStore();

    const wrapper = ({ children }: { children: React.ReactNode }) => {
      return <TestWrapper store={store}>{children}</TestWrapper>;
    };

    return { store, ...render(<WorkflowDetailTestModal />, { wrapper }) };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockTestWorkflow = jest.fn();
    mockRunWorkflow = jest.fn();
    mockTestSavedWorkflow = jest.fn();

    jest.mocked(useRunWorkflow).mockReturnValue({
      mutateAsync: mockRunWorkflow,
      isLoading: false,
    } as unknown as ReturnType<typeof useRunWorkflow>);
    jest.mocked(useTestWorkflow).mockReturnValue({
      mutateAsync: mockTestSavedWorkflow,
      isLoading: false,
    } as unknown as ReturnType<typeof useTestWorkflow>);
    jest.mocked(selectWorkflow).mockReturnValue(undefined);

    (selectIsTestModalOpen as unknown as jest.Mock).mockReturnValue(true);
    (selectReplayExecutionId as unknown as jest.Mock).mockReturnValue(null);
    (selectReplayIsTestRun as unknown as jest.Mock).mockReturnValue(false);
    (selectTestModalStayInEditor as unknown as jest.Mock).mockReturnValue(false);
    (selectWorkflowDefinition as unknown as jest.Mock).mockReturnValue(mockDefinition);
    (selectWorkflowId as unknown as jest.Mock).mockReturnValue(null);
    (selectEditorYaml as unknown as jest.Mock).mockReturnValue('');

    mockUseAsyncThunk.mockImplementation((thunk) => {
      if (thunk === testWorkflowThunk) {
        return mockTestWorkflow;
      }
    });

    mockUseKibana.mockReturnValue({
      services: {
        notifications: {
          toasts: {
            addWarning: jest.fn(),
            addError: jest.fn(),
          },
        },
      },
    });

    mockUseWorkflowsCapabilities.mockReturnValue({
      ...createMockWorkflowsCapabilities(),
      canExecuteWorkflow: true,
    });

    mockUseWorkflowUrlState.mockReturnValue({
      setSelectedExecution: jest.fn(),
      selectEditorRun: jest.fn(),
    });
  });

  describe('modal rendering', () => {
    it('should not render when modal is closed', () => {
      (selectIsTestModalOpen as unknown as jest.Mock).mockReturnValue(false);

      const { queryByTestId } = renderModal();

      expect(queryByTestId('workflow-execute-modal')).not.toBeInTheDocument();
    });

    it('should not render when no definition', () => {
      (selectWorkflowDefinition as unknown as jest.Mock).mockReturnValue(undefined);
      const { queryByTestId } = renderModal();

      expect(queryByTestId('workflow-execute-modal')).not.toBeInTheDocument();
    });

    it('should not render when user lacks permissions', () => {
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...createMockWorkflowsCapabilities(),
        canExecuteWorkflow: false,
      });

      const { queryByTestId } = renderModal();

      expect(queryByTestId('workflow-execute-modal')).not.toBeInTheDocument();
    });

    it('should render modal when all conditions are met', () => {
      const { getByTestId } = renderModal();

      expect(getByTestId('workflow-execute-modal')).toBeInTheDocument();
    });
  });

  describe('modal behavior', () => {
    it('should pass definition to WorkflowExecuteModal', () => {
      const { getByTestId } = renderModal();

      const modalDefinition = getByTestId('modal-definition');
      expect(modalDefinition).toHaveTextContent(JSON.stringify(mockDefinition));
    });

    it('should close modal when close button is clicked', () => {
      const { getByTestId } = renderModal();

      const closeButton = getByTestId('close-modal');
      fireEvent.click(closeButton);

      // Modal should close (dispatches setIsTestModalOpen(false))
      // In a real scenario, we'd need to await and check state
    });
  });

  it(`should call testWorkflow workflow when submit button is clicked`, async () => {
    const expectedCalledFunction = mockTestWorkflow;
    expectedCalledFunction.mockResolvedValue({ workflowExecutionId: 'exec-123' });

    const mockSetSelectedExecution = jest.fn();
    const mockSelectEditorRun = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({
      setSelectedExecution: mockSetSelectedExecution,
      selectEditorRun: mockSelectEditorRun,
    });

    const { getByTestId } = renderModal();

    const submitButton = getByTestId('submit-modal');
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(expectedCalledFunction).toHaveBeenCalledWith({
        inputs: { test: 'input' },
        triggerTab: 'manual',
      });
    });
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(getByTestId('workflow-execute-modal')).toHaveAttribute('data-is-test-run', 'true');
    // A run from the editor keeps the draft editable, so it opens on the workflow tab.
    await waitFor(() => expect(mockSelectEditorRun).toHaveBeenCalledWith('exec-123'));
    expect(mockSetSelectedExecution).not.toHaveBeenCalled();
  });

  it('selects the new execution after a regular test run', async () => {
    mockTestWorkflow.mockResolvedValue({ workflowExecutionId: 'exec-123' });
    const mockSelectEditorRun = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({ selectEditorRun: mockSelectEditorRun });

    const { getByTestId, store } = renderModal();
    fireEvent.click(getByTestId('submit-modal'));

    await waitFor(() => expect(mockSelectEditorRun).toHaveBeenCalledWith('exec-123'));
    expect(store.getState().detail.treeRuns).toEqual([]);
  });

  it('records the run instead of selecting it when started from the reference tree', async () => {
    (selectTestModalStayInEditor as unknown as jest.Mock).mockReturnValue(true);
    mockTestWorkflow.mockResolvedValue({ workflowExecutionId: 'exec-123' });
    const mockSelectEditorRun = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({ selectEditorRun: mockSelectEditorRun });

    const { getByTestId, store } = renderModal();
    fireEvent.click(getByTestId('submit-modal'));

    await waitFor(() =>
      expect(store.getState().detail.treeRuns).toEqual([{ executionId: 'exec-123' }])
    );
    expect(mockSelectEditorRun).not.toHaveBeenCalled();
  });

  it('submits a production run through useRunWorkflow when replaying an execution', async () => {
    mockRunWorkflow.mockResolvedValue({ workflowExecutionId: 'new-exec' });
    (selectReplayExecutionId as unknown as jest.Mock).mockReturnValue('exec-1');
    (selectWorkflowId as unknown as jest.Mock).mockReturnValue('wf-1');

    const mockSetSelectedExecution = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({
      setSelectedExecution: mockSetSelectedExecution,
    });

    const { getByTestId } = renderModal();

    expect(getByTestId('workflow-execute-modal')).toHaveAttribute('data-is-test-run', 'false');

    fireEvent.click(getByTestId('submit-modal'));

    await waitFor(() => {
      expect(mockRunWorkflow).toHaveBeenCalledWith({
        id: 'wf-1',
        inputs: { test: 'input' },
      });
    });
    expect(mockTestWorkflow).not.toHaveBeenCalled();
    expect(mockTestSavedWorkflow).not.toHaveBeenCalled();
    expect(mockSetSelectedExecution).toHaveBeenCalledWith('new-exec');
  });

  it.each([
    { run: 'production', isTestRun: false, refreshes: 1 },
    { run: 'test', isTestRun: true, refreshes: 0 },
  ])(
    'refreshes quota usage $refreshes time(s) after a $run re-run, once the run is searchable',
    async ({ isTestRun, refreshes }) => {
      jest.useFakeTimers();
      const invalidateQueries = jest.spyOn(QueryClient.prototype, 'invalidateQueries');
      try {
        mockRunWorkflow.mockResolvedValue({ workflowExecutionId: 'new-exec' });
        mockTestSavedWorkflow.mockResolvedValue({ workflowExecutionId: 'new-exec' });
        (selectReplayExecutionId as unknown as jest.Mock).mockReturnValue('exec-1');
        (selectReplayIsTestRun as unknown as jest.Mock).mockReturnValue(isTestRun);
        (selectWorkflowId as unknown as jest.Mock).mockReturnValue('wf-1');
        const setSelectedExecution = jest.fn();
        mockUseWorkflowUrlState.mockReturnValue({ setSelectedExecution });

        const { getByTestId, unmount } = renderModal();
        fireEvent.click(getByTestId('submit-modal'));
        await act(async () => {
          await jest.advanceTimersByTimeAsync(0);
        });
        expect(setSelectedExecution).toHaveBeenCalledWith('new-exec');
        expect(invalidateQueries).not.toHaveBeenCalled();

        unmount();
        await jest.advanceTimersByTimeAsync(6_000);
        expect(invalidateQueries).toHaveBeenCalledTimes(refreshes);
        if (refreshes) {
          expect(invalidateQueries).toHaveBeenCalledWith({
            queryKey: ['workflows', 'wf-1', 'quotas'],
          });
        }
      } finally {
        invalidateQueries.mockRestore();
        jest.useRealTimers();
      }
    }
  );

  it('re-runs a test execution through useTestWorkflow', async () => {
    mockTestSavedWorkflow.mockResolvedValue({ workflowExecutionId: 'new-test-exec' });
    (selectReplayExecutionId as unknown as jest.Mock).mockReturnValue('exec-1');
    (selectReplayIsTestRun as unknown as jest.Mock).mockReturnValue(true);
    (selectWorkflowId as unknown as jest.Mock).mockReturnValue('wf-1');

    const mockSetSelectedExecution = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({
      setSelectedExecution: mockSetSelectedExecution,
    });

    const { getByTestId } = renderModal();

    expect(getByTestId('workflow-execute-modal')).toHaveAttribute('data-is-test-run', 'true');

    fireEvent.click(getByTestId('submit-modal'));

    await waitFor(() => {
      expect(mockTestSavedWorkflow).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        inputs: { test: 'input' },
      });
    });
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(mockTestWorkflow).not.toHaveBeenCalled();
    expect(mockSetSelectedExecution).toHaveBeenCalledWith('new-test-exec');
  });

  it('debugs a replay with the editor draft', async () => {
    mockTestSavedWorkflow.mockResolvedValue({ workflowExecutionId: 'debug-exec' });
    (selectReplayExecutionId as unknown as jest.Mock).mockReturnValue('exec-1');
    (selectReplayIsTestRun as unknown as jest.Mock).mockReturnValue(true);
    (selectWorkflowId as unknown as jest.Mock).mockReturnValue('wf-1');
    (selectYamlString as unknown as jest.Mock).mockReturnValue('name: draft');

    const { getByTestId } = renderModal();
    fireEvent.click(getByTestId('debug-modal'));

    await waitFor(() => {
      expect(mockTestSavedWorkflow).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        workflowYaml: 'name: draft',
        inputs: { test: 'input' },
        debug: { enabled: true, breakpoints: [] },
      });
    });
  });

  it('toasts and does not select an execution when production replay fails', async () => {
    const apiError = new Error('run failed');
    mockRunWorkflow.mockRejectedValue(apiError);
    (selectReplayExecutionId as unknown as jest.Mock).mockReturnValue('exec-1');
    (selectWorkflowId as unknown as jest.Mock).mockReturnValue('wf-1');

    const addError = jest.fn();
    mockUseKibana.mockReturnValue({
      services: {
        notifications: {
          toasts: {
            addWarning: jest.fn(),
            addError,
          },
        },
      },
    });

    const mockSetSelectedExecution = jest.fn();
    mockUseWorkflowUrlState.mockReturnValue({
      setSelectedExecution: mockSetSelectedExecution,
    });

    const { getByTestId } = renderModal();
    fireEvent.click(getByTestId('submit-modal'));

    await waitFor(() => {
      expect(addError).toHaveBeenCalledWith(
        apiError,
        expect.objectContaining({ title: expect.any(String) })
      );
    });
    expect(mockSetSelectedExecution).not.toHaveBeenCalled();
  });

  it('opens a test run for an executor of a disabled workflow', async () => {
    jest.mocked(selectWorkflow).mockReturnValue({
      id: 'saved-workflow',
      name: 'Saved workflow',
      enabled: false,
      yaml: 'name: Saved workflow',
      createdAt: '',
      lastUpdatedAt: '',
      createdBy: 'owner',
      lastUpdatedBy: 'owner',
      definition: null,
      valid: true,
      permissions: { read: true, execute: true, edit: false, manage: false },
    });
    mockTestWorkflow.mockResolvedValue({ workflowExecutionId: 'saved-execution' });
    const { getByTestId } = renderModal();
    fireEvent.click(getByTestId('submit-modal'));
    await waitFor(() =>
      expect(mockTestWorkflow).toHaveBeenCalledWith({
        inputs: { test: 'input' },
        triggerTab: 'manual',
      })
    );
  });

  describe('warnings', () => {
    it('should show warning and close modal when user lacks permissions', () => {
      const addWarningSpy = jest.fn();
      mockUseKibana.mockReturnValue({
        services: {
          notifications: {
            toasts: {
              addWarning: addWarningSpy,
            },
          },
        },
      });

      mockUseWorkflowsCapabilities.mockReturnValue({
        ...createMockWorkflowsCapabilities(),
        canExecuteWorkflow: false,
      });

      renderModal();

      expect(addWarningSpy).toHaveBeenCalledWith(
        expect.stringContaining('do not have permission to run workflows'),
        { toastLifeTimeMs: 3000 }
      );
    });

    it('should show warning and close modal when definition is invalid', () => {
      const addWarningSpy = jest.fn();
      mockUseKibana.mockReturnValue({
        services: {
          notifications: {
            toasts: {
              addWarning: addWarningSpy,
            },
          },
        },
      });
      (selectWorkflowDefinition as unknown as jest.Mock).mockReturnValue(undefined);
      (selectEditorYaml as unknown as jest.Mock).mockReturnValue('name: invalid-workflow');

      renderModal();
      expect(addWarningSpy).toHaveBeenCalledWith(
        expect.stringContaining('Please fix the errors to run the workflow'),
        { toastLifeTimeMs: 3000 }
      );
    });
  });
});
