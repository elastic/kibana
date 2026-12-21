/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, EuiTable, EuiTableBody } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  ExecutionStatus,
  type WorkflowExecutionListItemDto,
  type WorkflowYaml,
} from '@kbn/workflows';
import type { RunWorkflowInputsModalProps } from '@kbn/workflows-ui';
import React from 'react';
import type { RunSettingsWorkflow } from '../../../../common/http_api/run_settings';
import type { LatestWorkflowExecution } from '../../hooks/use_latest_workflow_execution';
import type { WorkflowSummary } from '../../hooks/use_workflow_summaries';
import { AutomationRow } from './automation_row';

const mockRunAutomation = jest.fn();
let mockCanReadWorkflowExecution = true;
let mockCanReadManagedWorkflowExecution = true;
let mockCanUpdateWorkflow = true;
let mockCanWriteContextEngine = true;
jest.mock('../../hooks/use_can_write_context_engine', () => ({
  useCanWriteContextEngine: () => mockCanWriteContextEngine,
}));
const mockLatestExecution = jest.fn();

const createLatestWorkflowExecution = (
  overrides: Partial<LatestWorkflowExecution> = {}
): LatestWorkflowExecution => ({
  executions: undefined,
  unavailableWorkflowIds: [],
  isRunning: false,
  activeExecutionId: undefined,
  activeWorkflowId: undefined,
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
    <tr data-test-subj="contextRunWorkflowInputsModalStub">
      <td>
        <button type="button" onClick={() => onSubmit({ ticketId: 'T-1' })}>
          Submit inputs
        </button>
        <button type="button" onClick={onCancel}>
          Cancel inputs
        </button>
      </td>
    </tr>
  ),
  requiresUserSuppliedInputs: jest.requireActual('@kbn/workflows-ui').requiresUserSuppliedInputs,
  useWorkflowsCapabilities: () => ({
    canReadWorkflowExecution: mockCanReadWorkflowExecution,
    canReadManagedWorkflowExecution: mockCanReadManagedWorkflowExecution,
    canUpdateWorkflow: mockCanUpdateWorkflow,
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
    <tr data-test-subj="contextWorkflowYamlPreviewFlyout">
      <td>
        <span>{workflowName}</span>
        <span>{workflowId}</span>
        <button type="button" onClick={onClose}>
          Close preview
        </button>
      </td>
    </tr>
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
    <tr data-test-subj="contextAutomationDeleteConfirmModalStub">
      <td>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" onClick={() => void onConfirm()}>
          Confirm
        </button>
      </td>
    </tr>
  ),
}));

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

const defaultRow: RunSettingsWorkflow = {
  workflow_id: 'workflow-value-id',
  name: 'workflow-value-id',
  owner: 'custom',
  scheduled: true,
  interval: '1h',
  enabled: true,
  valid: true,
  edited: false,
  budget_controlled: false,
};

const managedRow: RunSettingsWorkflow = {
  ...defaultRow,
  workflow_id: 'system-dreaming-support',
  name: 'Dreaming: support',
  owner: 'managed',
  kind: 'dreaming',
  interval: '24h',
  budget_controlled: true,
};

const createWorkflowSummary = (overrides: Partial<WorkflowSummary> = {}): WorkflowSummary => ({
  id: defaultRow.workflow_id,
  name: 'My Workflow',
  enabled: true,
  ...overrides,
});

const createDefaultProps = (
  overrides: Partial<React.ComponentProps<typeof AutomationRow>> = {}
): React.ComponentProps<typeof AutomationRow> => ({
  row: defaultRow,
  onChangeSchedule: jest.fn().mockResolvedValue(true),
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
  renderWithProviders(
    <EuiTable>
      <EuiTableBody>
        <AutomationRow {...props} />
      </EuiTableBody>
    </EuiTable>
  );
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
    mockCanUpdateWorkflow = true;
    mockCanWriteContextEngine = true;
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

  it('falls back to the name of the row when the workflow has none', () => {
    renderAutomationRow({
      workflowSummary: { id: 'fallback-workflow-id' },
      row: { ...defaultRow, workflow_id: 'fallback-workflow-id', name: 'fallback-workflow-id' },
    });

    expect(screen.getByTestId('contextAiIndexAutomationRow')).toHaveTextContent(
      'fallback-workflow-id'
    );
  });

  it('links to the execution history of the workflow', () => {
    renderAutomationRow({
      row: { ...defaultRow, workflow_id: 'wf id/1' },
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
      row: managedRow,
      workflowSummary: createWorkflowSummary({
        id: managedRow.workflow_id,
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

  it('hides the execution history link of an invalid workflow', () => {
    renderAutomationRow({ row: { ...defaultRow, valid: false } });

    expect(screen.queryByTestId('contextAutomationExecutionHistoryLink')).not.toBeInTheDocument();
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

    it('does not ask for the execution history, and hides the last run, without access to it', () => {
      mockCanReadWorkflowExecution = false;
      renderAutomationRow(runnable);

      expect(mockLatestExecution).toHaveBeenCalledWith(
        ['workflow-value-id'],
        expect.objectContaining({ enabled: false })
      );
      expect(screen.getByTestId('contextAutomationLastExecution')).toHaveTextContent('-');
      expect(screen.getByTestId('contextAutomationLastExecution')).not.toHaveTextContent(
        'Status unavailable'
      );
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
    });

    it('shows when the workflow last ran, and a failed run as its status', () => {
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
      expect(screen.getByTestId('contextAutomationLastExecution')).toHaveTextContent(/ago|now/);
      expect(screen.getByTestId('contextAutomationStatus')).toHaveTextContent('Last run failed');
    });

    it('says so when the workflow never ran', () => {
      mockLatestExecution.mockReturnValue(createLatestWorkflowExecution({ executions: [] }));
      renderAutomationRow(runnable);

      expect(screen.getByTestId('contextAutomationLastExecution')).toHaveTextContent('Never run');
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

describe('AutomationRow table row', () => {
  beforeEach(() => {
    mockRunAutomation.mockClear();
    mockCanReadWorkflowExecution = true;
    mockCanReadManagedWorkflowExecution = true;
    mockCanUpdateWorkflow = true;
    mockCanWriteContextEngine = true;
    mockLatestExecution.mockReturnValue(createLatestWorkflowExecution({ executions: [] }));
  });

  const startedAt = (minutesAgo: number) =>
    new Date(Date.now() - minutesAgo * 60_000).toISOString();

  describe('owner, runs and status', () => {
    it.each([
      ['managed', managedRow, 'Managed'],
      ['custom', defaultRow, 'Custom'],
      ['template', { ...defaultRow, owner: 'template' as const }, 'Template'],
    ])('shows the %s owner as text', (_owner, row, label) => {
      renderAutomationRow({ row });

      expect(screen.getByTestId('contextAutomationOwner')).toHaveTextContent(label);
    });

    it('names a managed automation by what it does, not by its workflow', () => {
      renderAutomationRow({
        row: managedRow,
        workflowSummary: createWorkflowSummary({ name: 'x' }),
      });

      expect(screen.getByTestId('contextAutomationName')).toHaveTextContent(
        'Dreaming (session memories)'
      );
    });

    it('shows how often a scheduled automation runs, with a hint when the budget sets it', () => {
      renderAutomationRow({ row: managedRow });

      expect(screen.getByTestId('contextAutomationRuns')).toHaveTextContent('Every 24h');
      expect(screen.getByTestId('contextAutomationBudgetHint')).toBeInTheDocument();
      expect(screen.queryByTestId('contextAutomationEdited')).not.toBeInTheDocument();
    });

    it('shows an Edited badge, and no budget hint, for a schedule changed by hand', () => {
      renderAutomationRow({
        row: { ...managedRow, interval: '6h', edited: true, budget_controlled: false },
      });

      expect(screen.getByTestId('contextAutomationRuns')).toHaveTextContent('Every 6h');
      expect(screen.getByTestId('contextAutomationEdited')).toHaveTextContent('Edited');
      expect(screen.queryByTestId('contextAutomationBudgetHint')).not.toBeInTheDocument();
    });

    it('reads a manual automation as Manual and Ready', () => {
      renderAutomationRow({ row: { ...defaultRow, scheduled: false, interval: undefined } });

      expect(screen.getByTestId('contextAutomationRuns')).toHaveTextContent('Manual');
      expect(screen.getByTestId('contextAutomationStatus')).toHaveTextContent('Ready');
    });

    it('shows Enabled in words, and has no pause or resume button', () => {
      renderAutomationRow({ row: defaultRow });
      expect(screen.getByTestId('contextAutomationStatus')).toHaveTextContent('Enabled');
      expect(screen.queryByRole('button', { name: /pause|resume/i })).not.toBeInTheDocument();
    });

    it('shows Paused for a disabled automation', () => {
      renderAutomationRow({ row: { ...defaultRow, enabled: false } });

      expect(screen.getByTestId('contextAutomationStatus')).toHaveTextContent('Paused');
      expect(screen.getByTestId('contextAutomationNextRun')).toHaveTextContent('Paused');
    });

    it('shows Invalid for an invalid workflow, which is never reported as paused', () => {
      renderAutomationRow({ row: { ...defaultRow, enabled: false, valid: false } });

      expect(screen.getByTestId('contextAutomationStatus')).toHaveTextContent('Invalid');
    });

    it('shows when the automation is next scheduled to run', () => {
      mockLatestExecution.mockReturnValue(
        createLatestWorkflowExecution({
          executions: [
            {
              workflowId: 'workflow-value-id',
              execution: createExecution({
                id: 'run-1',
                status: ExecutionStatus.COMPLETED,
                startedAt: startedAt(30),
              }),
            },
          ],
        })
      );
      renderAutomationRow({ row: defaultRow });

      expect(screen.getByTestId('contextAutomationNextRun')).toHaveTextContent(
        /Est\. in (29|30) minutes/
      );
    });
  });

  describe('Run', () => {
    const runnable = {
      canRun: true,
      workflowSummary: createWorkflowSummary({ definition: workflowWithoutManualInputs }),
    };

    it('is Unknown, not Enabled, and cannot run or be rescheduled while its state is not known', () => {
      renderAutomationRow({ ...runnable, isStateUnknown: true });

      expect(screen.getByTestId('contextAutomationStatus')).toHaveTextContent('Unknown');
      expect(screen.getByTestId('contextRunAutomationButton')).toBeDisabled();
      expect(screen.getByTestId('contextAutomationNextRun')).toHaveTextContent('-');
    });

    it('is disabled with the reason on a paused automation, and does not run', () => {
      renderAutomationRow({ ...runnable, row: { ...defaultRow, enabled: false } });

      const button = screen.getByTestId('contextRunAutomationButton');
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(mockRunAutomation).not.toHaveBeenCalled();
    });

    it('gives the reason a paused or invalid row cannot run in the accessible name of Run', () => {
      renderAutomationRow({ ...runnable, row: { ...defaultRow, enabled: false } });

      expect(
        screen.getByRole('button', {
          name: 'Run My Workflow. Not available: This automation is paused. Resume it to run it.',
        })
      ).toBeDisabled();
    });

    it('names the invalid reason too', () => {
      renderAutomationRow({ ...runnable, row: { ...defaultRow, valid: false } });

      expect(
        screen.getByRole('button', { name: /Not available: This workflow is invalid/ })
      ).toBeDisabled();
    });

    it('names the row in its label', () => {
      renderAutomationRow({ ...runnable });

      expect(screen.getByRole('button', { name: 'Run My Workflow' })).toBeInTheDocument();
    });

    it('is disabled on an invalid workflow', () => {
      renderAutomationRow({ ...runnable, row: { ...defaultRow, valid: false } });

      expect(screen.getByTestId('contextRunAutomationButton')).toBeDisabled();
    });
  });

  describe('actions menu', () => {
    it('offers Change schedule on a scheduled row, and not on a manual one', () => {
      renderAutomationRow({ row: defaultRow });
      openActionsMenu();

      expect(screen.getByTestId('contextChangeScheduleButton')).toBeInTheDocument();
    });

    it('does not offer Change schedule on a manual row', () => {
      renderAutomationRow({ row: { ...defaultRow, scheduled: false, interval: undefined } });
      openActionsMenu();

      expect(screen.queryByTestId('contextChangeScheduleButton')).not.toBeInTheDocument();
    });

    it('does not offer Delete on a managed row', () => {
      renderAutomationRow({ row: managedRow });
      openActionsMenu();

      expect(screen.getByTestId('contextPreviewWorkflowButton')).toBeInTheDocument();
      expect(screen.getByTestId('contextOpenWorkflowButton')).toBeInTheDocument();
      expect(screen.getByTestId('contextChangeScheduleButton')).toBeInTheDocument();
      expect(screen.queryByTestId('contextRemoveAutomationButton')).not.toBeInTheDocument();
    });

    it('changes the schedule through the row, and says a managed row makes the budget Custom', async () => {
      const { onChangeSchedule } = renderAutomationRow({ row: managedRow });

      openActionsMenu();
      fireEvent.click(screen.getByTestId('contextChangeScheduleButton'));
      expect(screen.getByTestId('contextChangeScheduleBudgetNote')).toHaveTextContent(
        'The budget becomes Custom.'
      );
      fireEvent.change(screen.getByTestId('contextChangeScheduleSelect'), {
        target: { value: '6h' },
      });
      fireEvent.click(screen.getByTestId('contextChangeScheduleApply'));

      await waitFor(() => expect(onChangeSchedule).toHaveBeenCalledWith('6h'));
      await waitFor(() =>
        expect(screen.queryByTestId('contextChangeScheduleModal')).not.toBeInTheDocument()
      );
    });

    it('keeps the dialog open when the schedule could not be saved', async () => {
      renderAutomationRow({ onChangeSchedule: jest.fn().mockResolvedValue(false) });

      openActionsMenu();
      fireEvent.click(screen.getByTestId('contextChangeScheduleButton'));
      fireEvent.change(screen.getByTestId('contextChangeScheduleSelect'), {
        target: { value: '3h' },
      });
      fireEvent.click(screen.getByTestId('contextChangeScheduleApply'));

      await waitFor(() =>
        expect(screen.getByTestId('contextChangeScheduleModal')).toBeInTheDocument()
      );
    });

    it('does not offer Change schedule without the Workflows update privilege', () => {
      mockCanUpdateWorkflow = false;
      renderAutomationRow({ row: defaultRow });
      openActionsMenu();

      expect(screen.queryByTestId('contextChangeScheduleButton')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextPreviewWorkflowButton')).toBeInTheDocument();
    });

    it('offers neither Change schedule nor Delete without Context Engine write access', () => {
      mockCanWriteContextEngine = false;
      renderAutomationRow({ row: defaultRow });
      openActionsMenu();

      expect(screen.queryByTestId('contextChangeScheduleButton')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextRemoveAutomationButton')).not.toBeInTheDocument();
    });

    it('offers no budget note for a custom automation', () => {
      renderAutomationRow({ row: defaultRow });

      openActionsMenu();
      fireEvent.click(screen.getByTestId('contextChangeScheduleButton'));

      expect(screen.queryByTestId('contextChangeScheduleBudgetNote')).not.toBeInTheDocument();
    });
  });
});
