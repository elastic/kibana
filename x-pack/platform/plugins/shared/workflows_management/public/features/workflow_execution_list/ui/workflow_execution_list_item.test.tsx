/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiThemeProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import {
  buildTriggerQuotaSkipReason,
  ExecutionStatus,
  type WorkflowExecutionListItemDto,
} from '@kbn/workflows';
import {
  EXECUTION_HISTORY_COLUMN_WIDTHS,
  getExecutionHistoryColumns,
} from './workflow_execution_list_columns';

const executedByProfile: UserProfileWithAvatar = {
  uid: 'u_tal',
  enabled: true,
  user: {
    username: 'tal',
    full_name: 'Tal Borenstein',
    email: 'tal.borenstein@elastic.co',
  },
  data: {},
};

const baseExecution: WorkflowExecutionListItemDto = {
  id: 'exec-1',
  spaceId: 'default',
  status: ExecutionStatus.COMPLETED,
  isTestRun: false,
  startedAt: '2026-01-01T15:35:00Z',
  finishedAt: '2026-01-01T15:36:00Z',
  error: null,
  duration: 1000,
  workflowId: 'wf-1',
  workflowName: 'Test Workflow',
  executedBy: 'u_tal',
  triggeredBy: 'manual',
};

const renderColumns = (
  execution: WorkflowExecutionListItemDto,
  overrides: Partial<Parameters<typeof getExecutionHistoryColumns>[0]> = {}
) => {
  const columns = getExecutionHistoryColumns({
    euiTheme: {
      colors: { textSubdued: '#666' },
    } as Parameters<typeof getExecutionHistoryColumns>[0]['euiTheme'],
    showExecutionName: true,
    showExecutor: true,
    executedByUserProfiles: new Map([['u_tal', executedByProfile]]),
    showUnresolvedExecutors: true,
    timeZoneSetting: 'UTC',
    ...overrides,
  });

  return render(
    <EuiThemeProvider>
      <table>
        <tbody>
          <tr>
            {columns.map((col, i) => {
              const field =
                'field' in col ? (col.field as keyof WorkflowExecutionListItemDto) : undefined;
              const value = field ? execution[field] : undefined;
              const node =
                'render' in col && col.render ? col.render(value as never, execution) : null;
              return <td key={i}>{node}</td>;
            })}
          </tr>
        </tbody>
      </table>
    </EuiThemeProvider>
  );
};

describe('execution history columns', () => {
  it('uses fixed widths that leave room for Status/Started/Duration headers', () => {
    expect(EXECUTION_HISTORY_COLUMN_WIDTHS.status).toBe('160px');
    expect(EXECUTION_HISTORY_COLUMN_WIDTHS.started).toBe('120px');
    expect(EXECUTION_HISTORY_COLUMN_WIDTHS.duration).toBe('72px');
  });

  it('orders columns Execution name → Status → Started → Duration → Executed by', () => {
    const columns = getExecutionHistoryColumns({
      euiTheme: {
        colors: { textSubdued: '#666' },
      } as Parameters<typeof getExecutionHistoryColumns>[0]['euiTheme'],
      showExecutionName: true,
      showExecutor: true,
      executedByUserProfiles: new Map(),
      showUnresolvedExecutors: true,
      timeZoneSetting: 'UTC',
    });
    expect(columns.map((c) => ('field' in c ? c.field : undefined))).toEqual([
      'runName',
      'status',
      'startedAt',
      'duration',
      'executedBy',
    ]);
  });

  it('omits Execution name when the workflow is not using execution names', () => {
    const columns = getExecutionHistoryColumns({
      euiTheme: {
        colors: { textSubdued: '#666' },
      } as Parameters<typeof getExecutionHistoryColumns>[0]['euiTheme'],
      showExecutionName: false,
      showExecutor: true,
      executedByUserProfiles: new Map(),
      showUnresolvedExecutors: true,
      timeZoneSetting: 'UTC',
    });
    expect(columns.map((c) => ('field' in c ? c.field : undefined))).toEqual([
      'status',
      'startedAt',
      'duration',
      'executedBy',
    ]);
  });

  it('renders Success / Failed labels (never Completed / Error)', () => {
    renderColumns({ ...baseExecution, status: ExecutionStatus.COMPLETED });
    expect(screen.getByText('Success')).toBeInTheDocument();

    renderColumns({ ...baseExecution, status: ExecutionStatus.FAILED, id: 'exec-2' });
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();
    expect(screen.queryByText('Error')).not.toBeInTheDocument();
  });

  it('shows the quota skip reason beside the status', async () => {
    const cancellationReason = buildTriggerQuotaSkipReason({
      max: 20,
      window: '1d',
      key: 'alerts',
      resetsAt: '2026-01-02T00:00:00.000Z',
    });
    renderColumns({ ...baseExecution, status: ExecutionStatus.SKIPPED, cancellationReason });
    fireEvent.mouseOver(screen.getByText('Reason for skipped execution'));
    expect(await screen.findByText(cancellationReason)).toBeInTheDocument();
  });

  it('does not show cancellation messages as skip reasons', () => {
    renderColumns({
      ...baseExecution,
      status: ExecutionStatus.CANCELLED,
      cancellationReason: 'Cancelled by user',
    });
    expect(screen.queryByText('Reason for skipped execution')).not.toBeInTheDocument();
  });

  it('shows the execution name', () => {
    renderColumns({ ...baseExecution, runName: 'Deploy staging' });
    expect(screen.getByTestId('workflowExecutionListRunNameCell')).toHaveTextContent(
      'Deploy staging'
    );
  });

  it('renders a flask for test runs and none for production', () => {
    const { unmount } = renderColumns({ ...baseExecution, isTestRun: false });
    expect(screen.queryByTestId('workflowExecutionListItemRunModeIcon')).not.toBeInTheDocument();
    unmount();

    renderColumns({ ...baseExecution, isTestRun: true });
    expect(screen.getByLabelText('Test run')).toBeInTheDocument();
  });

  it('renders Step test tooltip when stepId is set', () => {
    renderColumns({ ...baseExecution, isTestRun: true, stepId: 'analyze_alerts' });
    expect(screen.getByLabelText('Step test: analyze_alerts')).toBeInTheDocument();
  });

  it('middle-truncates long executed-by principals next to the avatar', () => {
    const longUid = `u_mGBROF_q5bm${'x'.repeat(40)}_A5E_0`;
    renderColumns(
      {
        ...baseExecution,
        executedBy: longUid,
        status: ExecutionStatus.FAILED,
        isTestRun: true,
      },
      {
        executedByUserProfiles: new Map(),
        showUnresolvedExecutors: true,
      }
    );

    const cell = screen.getByTestId('workflowExecutionListExecutedByCell');
    expect(cell).toBeInTheDocument();
    // Name label is present as a sibling of the avatar (not avatar-only).
    expect(cell.textContent).toContain(longUid);
    expect(cell.querySelector('.euiTextTruncate, [class*="euiTextTruncate"]')).toBeTruthy();
    expect(screen.getByTestId('workflowExecutionListDurationCell')).toHaveTextContent('1s');
  });

  it('shows an em-dash duration for running executions', () => {
    renderColumns({
      ...baseExecution,
      status: ExecutionStatus.RUNNING,
      duration: null,
    });
    expect(screen.getByTestId('workflowExecutionListStatusPill')).toHaveTextContent('Running');
    expect(screen.getByTestId('workflowExecutionListDurationCell')).toHaveTextContent('—');
  });

  it('hides unresolved executor labels when showExecutor is false', () => {
    renderColumns(baseExecution, { showExecutor: false });
    expect(screen.queryByText('Tal Borenstein')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowExecutionListExecutedByCell')).toHaveTextContent('—');
  });

  it('renders resolved executor display names when showExecutor is true', () => {
    renderColumns(baseExecution, { showExecutor: true });
    expect(screen.getByText('Tal Borenstein')).toBeInTheDocument();
  });

  it('renders Action is required instead of the Waiting pill for wait-for-input runs', () => {
    renderColumns({ ...baseExecution, status: ExecutionStatus.WAITING_FOR_INPUT });

    expect(screen.getByTestId('workflowExecutionActionRequiredBadge')).toHaveTextContent(
      'Action is required'
    );
    expect(screen.queryByTestId('workflowExecutionListStatusPill')).not.toBeInTheDocument();
  });

  it('keeps the Waiting pill for timer waits', () => {
    renderColumns({ ...baseExecution, status: ExecutionStatus.WAITING });

    expect(screen.getByTestId('workflowExecutionListStatusPill')).toHaveTextContent('Waiting');
    expect(screen.queryByTestId('workflowExecutionActionRequiredBadge')).not.toBeInTheDocument();
  });
});
