/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  ExecutionStatus,
  type WorkflowExecutionListItemDto,
  type WorkflowYaml,
} from '@kbn/workflows';
import type { RunWorkflowInputsModalProps } from '@kbn/workflows-ui';
import React from 'react';
import type { AiIndexAutomation } from '../../../../common/http_api/ai_indices';
import type { LatestWorkflowExecution } from '../../hooks/use_latest_workflow_execution';
import type { WorkflowSummary } from '../../hooks/use_workflow_summaries';
import { AutomationRow } from './automation_row';

const mockRunAutomation = jest.fn();
let mockCanReadWorkflowExecution = true;
let mockCanReadManagedWorkflowExecution = true;
const mockLatestExecution = jest.fn();

const createLatestWorkflowExecution = (
  overrides: Partial<LatestWorkflowExecution> = {}
): LatestWorkflowExecution => ({
  executions: undefined,
  unavailableWorkflowIds: [],
  isRunning: false,
  activeExecutionId: undefined,
  isError: false,
  isLoading: false,
  ...overrides,
});

const createExecution = ({
  id,
  status,
  startedAt = '',
}: {
  id: string;
  status: ExecutionStatus;
  startedAt?: string;
}): WorkflowExecutionListItemDto => ({
  spaceId: 'default',
  isTestRun: false,
  error: null,
  finishedAt: '',
  duration: null,
  id,
  status,
  startedAt,
});

interface LatestWorkflowExecutionHookOptions {
  enabled?: boolean;
  awaitedExecutionIds?: readonly string[];
  onAwaitedObserved?: () => void;
}

jest.mock('../../hooks/use_latest_workflow_execution', () => ({
  useLatestWorkflowExecution: (
    workflowIds: string[],
    options?: LatestWorkflowExecutionHookOptions
  ) => mockLatestExecution(workflowIds, options),
}));

const mockRefreshKnowledgeDocumentsAfterRun = jest.fn();

jest.mock('../../hooks/use_refresh_knowledge_documents_after_run', () => ({
  useRefreshKnowledgeDocumentsAfterRun: (...args: unknown[]) =>
    mockRefreshKnowledgeDocumentsAfterRun(...args),
}));

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (appId: string, { path }: { path: string }) => `/app/${appId}${path}`,
      },
    },
  }),
}));

jest.mock('../../hooks/use_run_automation', () => ({
  useRunAutomation: ({ onStarted }: { onStarted?: (executionId: string) => void } = {}) => ({
    runAutomation: (...args: [string] | [string, Record<string, string>]) => {
      mockRunAutomation(...args);
      onStarted?.('run-started-locally');
    },
    isLoading: false,
  }),
}));

jest.mock('@kbn/workflows-ui', () => ({
  RunWorkflowInputsModal: ({
    onSubmit,
    onCancel,
  }: Pick<RunWorkflowInputsModalProps, 'onSubmit' | 'onCancel'>) => (
    <div data-test-subj="contextRunWorkflowInputsModalStub">
      <button type="button" onClick={() => onSubmit({ ticketId: 'T-1' })}>
        Submit inputs
      </button>
      <button type="button" onClick={onCancel}>
        Cancel inputs
      </button>
    </div>
  ),
  requiresUserSuppliedInputs: jest.requireActual('@kbn/workflows-ui').requiresUserSuppliedInputs,
  useWorkflowsCapabilities: () => ({
    canReadWorkflowExecution: mockCanReadWorkflowExecution,
    canReadManagedWorkflowExecution: mockCanReadManagedWorkflowExecution,
  }),
}));

const workflowWithoutManualInputs: WorkflowYaml = {
  version: '1',
  name: 'No inputs workflow',
  enabled: true,
  triggers: [{ type: 'manual' }],
  steps: [{ name: 'step1', type: 'console', with: { message: 'hi' } }],
};

const workflowWithRequiredInputs: WorkflowYaml = {
  version: '1',
  name: 'Inputs workflow',
  enabled: true,
  triggers: [
    {
      type: 'manual',
      inputs: {
        type: 'object',
        properties: { ticketId: { type: 'string' } },
        required: ['ticketId'],
      },
    },
  ],
  steps: [{ name: 'step1', type: 'console', with: { message: 'hi' } }],
};

jest.mock('./workflow_yaml_preview_flyout', () => ({
  WorkflowYamlPreviewFlyout: ({
    workflowId,
    workflowName,
    onClose,
  }: {
    workflowId: string;
    workflowName: string;
    onClose: () => void;
  }) => (
    <div data-test-subj="contextWorkflowYamlPreviewFlyout">
      <span>{workflowName}</span>
      <span>{workflowId}</span>
      <button type="button" onClick={onClose}>
        Close preview
      </button>
    </div>
  ),
}));

jest.mock('./automation_delete_confirm_modal', () => ({
  AutomationDeleteConfirmModal: ({
    onCancel,
    onConfirm,
  }: {
    name: string;
    onCancel: () => void;
    onConfirm: () => Promise<boolean | void>;
  }) => (
    <div data-test-subj="contextAutomationDeleteConfirmModalStub">
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      <button type="button" onClick={() => void onConfirm()}>
        Confirm
      </button>
    </div>
  ),
}));

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

const defaultAutomation: AiIndexAutomation = {
  type: 'workflow',
  value: 'workflow-value-id',
};

const createWorkflowSummary = (overrides: Partial<WorkflowSummary> = {}): WorkflowSummary => ({
  id: defaultAutomation.value,
  name: 'My Workflow',
  enabled: true,
  ...overrides,
});

const createDefaultProps = (
  overrides: Partial<React.ComponentProps<typeof AutomationRow>> = {}
): React.ComponentProps<typeof AutomationRow> => ({
  automation: defaultAutomation,
  workflowSummary: createWorkflowSummary(),
  editHref: '/app/workflows/workflow-1',
  isReadOnly: false,
  isBusy: false,
  canRun: false,
  onDelete: jest.fn().mockResolvedValue(true),
  ...overrides,
});

const renderAutomationRow = (
  overrides: Partial<React.ComponentProps<typeof AutomationRow>> = {}
) => {
  const props = createDefaultProps(overrides);
  renderWithProviders(<AutomationRow {...props} />);
  return props;
};

const getLatestHookOptions = (): LatestWorkflowExecutionHookOptions | undefined => {
  const lastCall = mockLatestExecution.mock.calls.at(-1);
  return lastCall?.[1];
};

const openActionsMenu = () => {
  fireEvent.click(screen.getByTestId('contextAutomationRowActionsButton'));
};

describe('AutomationRow', () => {
  beforeEach(() => {
    mockRunAutomation.mockClear();
    mockCanReadWorkflowExecution = true;
    mockCanReadManagedWorkflowExecution = true;
    mockLatestExecution.mockReturnValue(
      createLatestWorkflowExecution({ executions: undefined, isLoading: true })
    );
  });

  it('renders the resolved workflow name when provided', () => {
    renderAutomationRow({
      workflowSummary: createWorkflowSummary({ name: 'Resolved Workflow Name' }),
    });

    expect(screen.getByTestId('contextAiIndexAutomationRow')).toHaveTextContent(
      'Resolved Workflow Name'
    );
  });

  it('falls back to automation.value as the display name when name is undefined', () => {
    renderAutomationRow({
      workflowSummary: { id: 'fallback-workflow-id' },
      automation: { type: 'workflow', value: 'fallback-workflow-id' },
    });

    expect(screen.getByTestId('contextAiIndexAutomationRow')).toHaveTextContent(
      'fallback-workflow-id'
    );
  });

  it('links to the execution history of the workflow', () => {
    renderAutomationRow({
      automation: { type: 'workflow', value: 'wf id/1' },
      workflowSummary: createWorkflowSummary({
        id: 'wf id/1',
        definition: workflowWithoutManualInputs,
      }),
    });

    expect(screen.getByTestId('contextAutomationExecutionHistoryLink')).toHaveAttribute(
      'href',
      '/app/workflows/wf%20id%2F1?tab=executions'
    );
  });

  it('hides the execution history link when the user cannot read executions', () => {
    mockCanReadWorkflowExecution = false;
    renderAutomationRow({
      workflowSummary: createWorkflowSummary({ definition: workflowWithoutManualInputs }),
    });

    expect(screen.queryByTestId('contextAutomationExecutionHistoryLink')).not.toBeInTheDocument();
  });

  it('hides the execution history link of a managed workflow without the managed execution privilege', () => {
    mockCanReadManagedWorkflowExecution = false;
    renderAutomationRow({
      workflowSummary: createWorkflowSummary({
        managed: true,
        definition: workflowWithoutManualInputs,
      }),
    });

    expect(screen.queryByTestId('contextAutomationExecutionHistoryLink')).not.toBeInTheDocument();
  });

  it('keeps the execution history link of an unmanaged workflow without the managed privilege', () => {
    mockCanReadManagedWorkflowExecution = false;
    renderAutomationRow({
      workflowSummary: createWorkflowSummary({ definition: workflowWithoutManualInputs }),
    });

    expect(screen.getByTestId('contextAutomationExecutionHistoryLink')).toBeInTheDocument();
  });

  it('hides the execution history link when the workflow cannot be read', () => {
    renderAutomationRow({ workflowSummary: createWorkflowSummary({ definition: null }) });

    expect(screen.queryByTestId('contextAutomationExecutionHistoryLink')).not.toBeInTheDocument();
  });

  it('renders an Enabled badge when enabled is true', () => {
    renderAutomationRow({ workflowSummary: createWorkflowSummary({ enabled: true }) });

    expect(screen.getByText('Enabled')).toBeInTheDocument();
  });

  it('renders a Disabled badge when enabled is false', () => {
    renderAutomationRow({ workflowSummary: createWorkflowSummary({ enabled: false }) });

    expect(screen.getByText('Disabled')).toBeInTheDocument();
  });

  it('renders no badge when enabled is undefined', () => {
    renderAutomationRow({ workflowSummary: createWorkflowSummary({ enabled: undefined }) });

    expect(screen.queryByText('Enabled')).not.toBeInTheDocument();
    expect(screen.queryByText('Disabled')).not.toBeInTheDocument();
  });

  it('opens the YAML preview flyout when View is chosen from the actions menu', () => {
    renderAutomationRow({ workflowSummary: createWorkflowSummary({ name: 'My Workflow' }) });

    openActionsMenu();
    fireEvent.click(screen.getByTestId('contextPreviewWorkflowButton'));

    const flyout = screen.getByTestId('contextWorkflowYamlPreviewFlyout');
    expect(flyout).toBeInTheDocument();
    expect(flyout).toHaveTextContent('My Workflow');
    expect(flyout).toHaveTextContent('workflow-value-id');
  });

  it('shows only View in the actions menu when isReadOnly is true', () => {
    renderAutomationRow({ isReadOnly: true });

    openActionsMenu();

    expect(screen.getByTestId('contextPreviewWorkflowButton')).toBeInTheDocument();
    expect(screen.queryByTestId('contextOpenWorkflowButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextRemoveAutomationButton')).not.toBeInTheDocument();
  });

  it('shows Edit and Delete in the actions menu when isReadOnly is false', () => {
    renderAutomationRow({ isReadOnly: false, editHref: '/app/workflows/edit/123' });

    openActionsMenu();

    const link = screen.getByTestId('contextOpenWorkflowButton');
    expect(link).toHaveAttribute('href', '/app/workflows/edit/123');
    expect(screen.getByTestId('contextRemoveAutomationButton')).toBeInTheDocument();
  });

  it('disables the delete menu item when isBusy is true', () => {
    renderAutomationRow({ isBusy: true });

    openActionsMenu();

    expect(screen.getByTestId('contextRemoveAutomationButton')).toBeDisabled();
  });

  it('opens the delete confirm modal without calling onDelete when Delete is chosen', () => {
    const { onDelete } = renderAutomationRow();

    openActionsMenu();
    fireEvent.click(screen.getByTestId('contextRemoveAutomationButton'));

    expect(screen.getByTestId('contextAutomationDeleteConfirmModalStub')).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('calls onDelete once and closes the modal when delete is confirmed', async () => {
    const { onDelete } = renderAutomationRow();

    openActionsMenu();
    fireEvent.click(screen.getByTestId('contextRemoveAutomationButton'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('contextAutomationDeleteConfirmModalStub')).not.toBeInTheDocument();
  });

  it('keeps the modal open when onDelete reports a failed save', async () => {
    renderAutomationRow({ onDelete: jest.fn().mockResolvedValue(false) });

    openActionsMenu();
    fireEvent.click(screen.getByTestId('contextRemoveAutomationButton'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(screen.getByTestId('contextAutomationDeleteConfirmModalStub')).toBeInTheDocument();
    });
  });

  it('does not call onDelete and closes the modal when delete is cancelled', () => {
    const { onDelete } = renderAutomationRow();

    openActionsMenu();
    fireEvent.click(screen.getByTestId('contextRemoveAutomationButton'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByTestId('contextAutomationDeleteConfirmModalStub')).not.toBeInTheDocument();
  });

  it('disables Run when the workflow definition is unavailable', () => {
    renderAutomationRow({
      canRun: true,
      workflowSummary: undefined,
    });

    expect(screen.getByTestId('contextRunAutomationButton')).toBeDisabled();
    expect(mockRunAutomation).not.toHaveBeenCalled();
  });

  it('disables Run when workflow summary omits definition', () => {
    renderAutomationRow({
      canRun: true,
      workflowSummary: createWorkflowSummary(),
    });

    expect(screen.getByTestId('contextRunAutomationButton')).toBeDisabled();
  });

  it('runs the workflow directly when Run is chosen and no manual inputs are required', () => {
    renderAutomationRow({
      canRun: true,
      workflowSummary: createWorkflowSummary({ definition: workflowWithoutManualInputs }),
    });

    fireEvent.click(screen.getByTestId('contextRunAutomationButton'));

    expect(mockRunAutomation).toHaveBeenCalledWith('workflow-value-id');
    expect(screen.queryByTestId('contextRunWorkflowInputsModalStub')).not.toBeInTheDocument();
  });

  it('opens the inputs modal when Run is chosen and manual inputs are required', () => {
    renderAutomationRow({
      canRun: true,
      workflowSummary: createWorkflowSummary({ definition: workflowWithRequiredInputs }),
    });

    fireEvent.click(screen.getByTestId('contextRunAutomationButton'));

    expect(mockRunAutomation).not.toHaveBeenCalled();
    expect(screen.getByTestId('contextRunWorkflowInputsModalStub')).toBeInTheDocument();
  });

  it('runs the workflow with submitted input values from the inputs modal', () => {
    renderAutomationRow({
      canRun: true,
      workflowSummary: createWorkflowSummary({ definition: workflowWithRequiredInputs }),
    });

    fireEvent.click(screen.getByTestId('contextRunAutomationButton'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit inputs' }));

    expect(mockRunAutomation).toHaveBeenCalledWith('workflow-value-id', { ticketId: 'T-1' });
    expect(screen.queryByTestId('contextRunWorkflowInputsModalStub')).not.toBeInTheDocument();
  });

  describe('run state and last execution', () => {
    const runnable = {
      canRun: true,
      workflowSummary: createWorkflowSummary({ definition: workflowWithoutManualInputs }),
    };

    it('shows a spinner linking to the running execution instead of Run', () => {
      mockLatestExecution.mockReturnValue(
        createLatestWorkflowExecution({
          executions: [
            {
              workflowId: 'workflow-value-id',
              execution: createExecution({
                id: 'run-1',
                status: ExecutionStatus.RUNNING,
                startedAt: new Date().toISOString(),
              }),
            },
          ],
          activeExecutionId: 'run-1',
          isRunning: true,
        })
      );
      renderAutomationRow(runnable);

      expect(screen.queryByTestId('contextRunAutomationButton')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextAutomationRunning')).toHaveAttribute(
        'href',
        '/app/workflows/workflow-value-id?tab=executions&executionId=run-1'
      );
    });

    it('refreshes the knowledge documents of its AI index when the run ends', () => {
      mockLatestExecution.mockReturnValue({
        execution: { id: 'run-1', status: 'running', startedAt: new Date().toISOString() },
        activeExecutionId: 'run-1',
        isRunning: true,
        isLoading: false,
      });
      renderAutomationRow({ ...runnable, aiIndexId: 'my-index' });

      expect(mockRefreshKnowledgeDocumentsAfterRun).toHaveBeenLastCalledWith('my-index', true);
    });

    it('shows the running spinner to users who cannot run workflows', () => {
      mockLatestExecution.mockReturnValue(
        createLatestWorkflowExecution({
          executions: [
            {
              workflowId: 'workflow-value-id',
              execution: createExecution({
                id: 'run-1',
                status: ExecutionStatus.RUNNING,
                startedAt: new Date().toISOString(),
              }),
            },
          ],
          activeExecutionId: 'run-1',
          isRunning: true,
        })
      );
      renderAutomationRow({ ...runnable, canRun: false });

      expect(screen.getByTestId('contextAutomationRunning')).toBeInTheDocument();
      expect(screen.queryByTestId('contextRunAutomationButton')).not.toBeInTheDocument();
    });

    it('says the status is unavailable when the execution query fails', () => {
      mockLatestExecution.mockReturnValue(
        createLatestWorkflowExecution({
          executions: [],
          unavailableWorkflowIds: ['workflow-value-id'],
          isError: true,
        })
      );
      renderAutomationRow(runnable);

      expect(screen.getByTestId('contextAutomationLastExecution')).toHaveTextContent(
        'Status unavailable'
      );
      expect(screen.getByTestId('contextRunAutomationButton')).toBeEnabled();
    });

    it('shows the status in place of the time for a skipped run without a start time', () => {
      mockLatestExecution.mockReturnValue(
        createLatestWorkflowExecution({
          executions: [
            {
              workflowId: 'workflow-value-id',
              execution: createExecution({ id: 'run-2', status: ExecutionStatus.SKIPPED }),
            },
          ],
        })
      );
      renderAutomationRow(runnable);

      expect(screen.getByTestId('contextAutomationLastExecution')).toHaveTextContent('Skipped');
      expect(
        screen.getByTestId('contextAutomationLastExecutionStatus-skipped')
      ).toBeInTheDocument();
    });

    it('shows when the workflow last ran and how it ended', () => {
      mockLatestExecution.mockReturnValue(
        createLatestWorkflowExecution({
          executions: [
            {
              workflowId: 'workflow-value-id',
              execution: createExecution({
                id: 'run-1',
                status: ExecutionStatus.FAILED,
                startedAt: new Date().toISOString(),
              }),
            },
          ],
        })
      );
      renderAutomationRow(runnable);

      expect(screen.getByTestId('contextRunAutomationButton')).toBeEnabled();
      expect(screen.getByTestId('contextAutomationLastExecutionStatus-failed')).toBeInTheDocument();
    });

    it('says so when the workflow never ran', () => {
      mockLatestExecution.mockReturnValue(createLatestWorkflowExecution({ executions: [] }));
      renderAutomationRow(runnable);

      expect(screen.getByTestId('contextAutomationLastExecution')).toHaveTextContent('Never run');
    });

    it('shows no last run before the workflow definition loads', () => {
      renderAutomationRow({ workflowSummary: createWorkflowSummary() });

      expect(screen.queryByTestId('contextAutomationLastExecution')).not.toBeInTheDocument();
    });

    it('clears awaitedExecutionIds when the hook calls onAwaitedObserved', () => {
      mockLatestExecution.mockImplementation(
        (_workflowIds: string[], options?: LatestWorkflowExecutionHookOptions) =>
          createLatestWorkflowExecution({
            executions: undefined,
            isRunning: (options?.awaitedExecutionIds?.length ?? 0) > 0,
          })
      );
      renderAutomationRow(runnable);

      fireEvent.click(screen.getByTestId('contextRunAutomationButton'));

      const optionsWithAwaited = getLatestHookOptions();
      expect(optionsWithAwaited?.awaitedExecutionIds).toEqual(['run-started-locally']);
      expect(optionsWithAwaited?.onAwaitedObserved).toBeDefined();
      expect(screen.getByTestId('contextAutomationRunning')).toHaveAttribute(
        'href',
        '/app/workflows/workflow-value-id?tab=executions&executionId=run-started-locally'
      );

      act(() => {
        optionsWithAwaited?.onAwaitedObserved?.();
      });

      expect(getLatestHookOptions()?.awaitedExecutionIds).toBeUndefined();
      expect(screen.getByTestId('contextRunAutomationButton')).toBeInTheDocument();
    });
  });
});
