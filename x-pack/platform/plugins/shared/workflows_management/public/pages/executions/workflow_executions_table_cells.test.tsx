/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import {
  buildTriggerQuotaSkipReason,
  ExecutionStatus,
  type WorkflowExecutionListItemDto,
} from '@kbn/workflows';
import { WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID } from '@kbn/workflows/common/constants';
import {
  WorkflowExecutionDurationCell,
  WorkflowExecutionIdentityCell,
  WorkflowExecutionRunNameCell,
  WorkflowExecutionStartedAtCell,
  WorkflowExecutionTagsCell,
  WorkflowExecutionWorkflowCell,
} from './workflow_executions_table_cells';
import { createStartServicesMock } from '../../mocks';
import { getTestProvider } from '../../shared/mocks/test_providers';

jest.mock('../../shared/ui/formatted_relative_enhanced/formatted_relative_enhanced', () => ({
  FormattedRelativeEnhanced: ({ value }: { value: Date }) => <span>{value.toISOString()}</span>,
}));

jest.mock('../../shared/ui/use_formatted_date', () => ({
  useGetFormattedDateTime: () => (date: Date) => date.toISOString(),
}));

const createExecution = (
  overrides: Partial<WorkflowExecutionListItemDto> = {}
): WorkflowExecutionListItemDto => ({
  spaceId: 'default',
  id: 'exec-1',
  status: ExecutionStatus.COMPLETED,
  isTestRun: false,
  startedAt: '2026-01-01T00:00:00Z',
  finishedAt: '2026-01-01T00:00:03Z',
  duration: 3000,
  error: null,
  ...overrides,
});

describe('WorkflowExecutionRunNameCell', () => {
  it('renders the execution name', () => {
    render(
      <WorkflowExecutionRunNameCell execution={createExecution({ runName: 'Deploy staging' })} />,
      {
        wrapper: getTestProvider({}),
      }
    );

    expect(screen.getByTestId('executionsTableRunName')).toHaveTextContent('Deploy staging');
  });

  it('renders nothing for unnamed runs, like the other empty cells', () => {
    render(<WorkflowExecutionRunNameCell execution={createExecution({ runName: undefined })} />, {
      wrapper: getTestProvider({}),
    });

    expect(screen.queryByTestId('executionsTableRunName')).not.toBeInTheDocument();
  });
});

describe('WorkflowExecutionWorkflowCell', () => {
  const onOpen = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders workflow name as a link', () => {
    render(
      <WorkflowExecutionWorkflowCell
        execution={createExecution({
          status: ExecutionStatus.COMPLETED,
          workflowName: 'OpenAI entity extraction',
        })}
        onOpen={onOpen}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByTestId('workflowExecutionWorkflowLink')).toHaveTextContent(
      'OpenAI entity extraction'
    );
    expect(screen.getByTestId('executionsTableWorkflowName')).toBeInTheDocument();
  });

  it('opens execution details when workflow link is clicked', () => {
    const execution = createExecution({
      status: ExecutionStatus.COMPLETED,
      workflowName: 'OpenAI entity extraction',
    });

    render(<WorkflowExecutionWorkflowCell execution={execution} onOpen={onOpen} />, {
      wrapper: getTestProvider({}),
    });

    fireEvent.click(screen.getByTestId('workflowExecutionWorkflowLink'));
    expect(onOpen).toHaveBeenCalledWith(execution);
  });

  it('shows only the workflow name in the workflow column', () => {
    render(
      <WorkflowExecutionWorkflowCell
        execution={createExecution({ workflowName: 'Deploy', runName: 'Deploy staging' })}
        onOpen={onOpen}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByTestId('workflowExecutionWorkflowLink')).toHaveTextContent('Deploy');
    expect(screen.queryByText('Deploy staging')).not.toBeInTheDocument();
  });

  it('shows why a workflow execution was skipped', async () => {
    const cancellationReason = buildTriggerQuotaSkipReason({
      max: 20,
      window: '1d',
      key: 'alerts',
      resetsAt: '2026-01-02T00:00:00.000Z',
    });
    const execution = createExecution({
      workflowName: 'Deploy',
      status: ExecutionStatus.SKIPPED,
      cancellationReason,
    });
    render(<WorkflowExecutionWorkflowCell execution={execution} onOpen={onOpen} />, {
      wrapper: getTestProvider({}),
    });
    fireEvent.mouseOver(screen.getByText('Reason for skipped execution'));
    expect(await screen.findByText(cancellationReason)).toBeInTheDocument();
  });

  it('renders action required badge when status is WAITING_FOR_INPUT', () => {
    render(
      <WorkflowExecutionWorkflowCell
        execution={createExecution({
          status: ExecutionStatus.WAITING_FOR_INPUT,
          workflowName: 'OpenAI entity extraction',
        })}
        onOpen={onOpen}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByTestId('workflowExecutionActionRequiredBadge')).toBeInTheDocument();
    expect(screen.getByTestId('workflowExecutionActionRequiredBadge')).toHaveTextContent(
      'Action is required'
    );
  });

  it('does not render action required badge for other statuses', () => {
    render(
      <WorkflowExecutionWorkflowCell
        execution={createExecution({
          status: ExecutionStatus.RUNNING,
          workflowName: 'OpenAI entity extraction',
        })}
        onOpen={onOpen}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.queryByTestId('workflowExecutionActionRequiredBadge')).not.toBeInTheDocument();
  });
});

describe('WorkflowExecutionStartedAtCell', () => {
  it('renders relative started time with full date tooltip content', () => {
    const startedAt = '2026-01-01T00:00:00Z';

    render(
      <WorkflowExecutionStartedAtCell
        execution={createExecution({
          status: ExecutionStatus.COMPLETED,
          startedAt,
        })}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByTestId('workflowExecutionStartedAtCell')).toHaveTextContent(
      new Date(startedAt).toISOString()
    );
  });
});

describe('WorkflowExecutionDurationCell', () => {
  it('renders formatted duration when available', () => {
    render(
      <WorkflowExecutionDurationCell
        execution={createExecution({
          status: ExecutionStatus.COMPLETED,
          duration: 2200,
        })}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByTestId('workflowExecutionDurationCell')).toHaveTextContent('2s');
  });

  it('renders in progress spinner when duration is missing and execution is not finished', () => {
    render(
      <WorkflowExecutionDurationCell
        execution={createExecution({
          status: ExecutionStatus.RUNNING,
          duration: null,
        })}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByTestId('workflowExecutionDurationInProgress')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowExecutionDurationCell')).not.toBeInTheDocument();
  });

  it('renders nothing when duration is missing and execution is finished', () => {
    const { container } = render(
      <WorkflowExecutionDurationCell
        execution={createExecution({
          status: ExecutionStatus.COMPLETED,
          duration: null,
        })}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('WorkflowExecutionTagsCell', () => {
  it('shows two badges and an overflow control for five tags', () => {
    render(
      <WorkflowExecutionTagsCell
        execution={createExecution({
          tags: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
        })}
      />,
      { wrapper: getTestProvider({}) }
    );

    expect(screen.getByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('bravo')).toBeInTheDocument();
    expect(screen.queryByText('charlie')).not.toBeInTheDocument();
    expect(screen.getByTestId('executionsTableTagsOverflow')).toHaveTextContent('+3');
  });

  it('opens a popover with all tags when overflow is clicked', () => {
    render(
      <WorkflowExecutionTagsCell
        execution={createExecution({
          tags: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
        })}
      />,
      { wrapper: getTestProvider({}) }
    );

    fireEvent.click(screen.getByTestId('executionsTableTagsOverflow'));

    expect(screen.getByText('charlie')).toBeInTheDocument();
    expect(screen.getByText('delta')).toBeInTheDocument();
    expect(screen.getByText('echo')).toBeInTheDocument();
    // Visible + popover copies: all five names appear at least once.
    expect(screen.getAllByText('alpha').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('bravo').length).toBeGreaterThanOrEqual(1);
  });
});

describe('WorkflowExecutionIdentityCell', () => {
  const renderWithShowExecutor = (
    execution: WorkflowExecutionListItemDto,
    field: 'executedBy' | 'effectiveIdentity',
    showExecutor: boolean
  ) => {
    const services = createStartServicesMock();
    services.settings.client.get.mockImplementation((key: string, defaultValue?: unknown) =>
      key === WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID ? showExecutor : defaultValue
    );
    return render(<WorkflowExecutionIdentityCell execution={execution} field={field} />, {
      wrapper: getTestProvider({ services }),
    });
  };

  const ownerRun = createExecution({
    executedBy: 'u_bob',
    executedByName: 'Bob Smith',
    triggeredBy: 'manual',
    effectiveIdentity: {
      type: 'user',
      mode: 'owner',
      username: 'Alice',
      realm: 'native',
      profileUid: 'u_alice',
    },
  });

  it('renders stored starter display name and user run identity when showExecutor is on', () => {
    const { rerender } = renderWithShowExecutor(ownerRun, 'executedBy', true);
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();

    rerender(<WorkflowExecutionIdentityCell execution={ownerRun} field="effectiveIdentity" />);
    expect(screen.getByText('Alice (Owner)')).toBeInTheDocument();
  });

  it('hides starter and run identity user details when showExecutor is off', () => {
    const { container, unmount } = renderWithShowExecutor(ownerRun, 'executedBy', false);
    expect(container).toBeEmptyDOMElement();
    unmount();

    renderWithShowExecutor(ownerRun, 'effectiveIdentity', false);
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.queryByText(/Alice|Bob/i)).not.toBeInTheDocument();
  });

  it('shows service account run identity even when showExecutor is off', () => {
    renderWithShowExecutor(
      createExecution({
        triggeredBy: 'scheduled',
        effectiveIdentity: { type: 'service_account', id: 'kibana/reader' },
      }),
      'effectiveIdentity',
      false
    );
    expect(screen.getByText('kibana/reader')).toBeInTheDocument();
  });
});
