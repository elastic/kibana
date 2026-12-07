/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { Step, WorkflowExecutionHistoryModel } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowTriggersAndSteps } from './workflow_triggers_and_steps';
import type { WorkflowTrigger } from '../../../../common/lib/trigger_types';
import { getWorkflowNextExecutionTime } from '../../../lib/next_execution_time';
import { TestProvider } from '../../../shared/mocks/test_providers';
import { useGetFormattedDateTime } from '../../../shared/ui/use_formatted_date';

jest.mock('../../../lib/next_execution_time');
jest.mock('../../../shared/ui/use_formatted_date');

describe('WorkflowTriggersAndSteps', () => {
  const mockGetWorkflowNextExecutionTime = jest.fn();
  const mockGetFormattedDateTime = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ legacyFakeTimers: true });
    (getWorkflowNextExecutionTime as jest.Mock).mockImplementation(
      mockGetWorkflowNextExecutionTime
    );
    (useGetFormattedDateTime as jest.Mock).mockReturnValue(mockGetFormattedDateTime);

    global.ResizeObserver = jest.fn().mockImplementation(() => ({
      observe: jest.fn(),
      disconnect: jest.fn(),
      unobserve: jest.fn(),
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should render scheduled label tooltip when next execution cannot be computed', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime.bind(jest) });
    mockGetWorkflowNextExecutionTime.mockReturnValue(null);

    render(
      <WorkflowTriggersAndSteps
        triggers={[{ type: 'scheduled', with: { every: '5m' } }]}
        steps={[]}
        history={[]}
      />,
      { wrapper: TestProvider }
    );

    expect(document.querySelector('[title="Scheduled"]')).toBeInTheDocument();
    expect(mockGetWorkflowNextExecutionTime).not.toHaveBeenCalled();

    await user.hover(document.querySelector('.euiToolTipAnchor')!);
    jest.runOnlyPendingTimers();

    expect(await screen.findByText('Scheduled')).toBeInTheDocument();
    expect(mockGetWorkflowNextExecutionTime).toHaveBeenCalledWith(
      [{ type: 'scheduled', with: { every: '5m' } }],
      [],
      undefined
    );
    expect(screen.queryByText(/Next execution/)).not.toBeInTheDocument();
  });

  it('should compute the next execution in the workflow timezone', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime.bind(jest) });
    mockGetWorkflowNextExecutionTime.mockReturnValue(null);
    const triggers: WorkflowTrigger[] = [
      { type: 'scheduled', with: { rrule: { freq: 'DAILY', interval: 1, byhour: [9] } } },
    ];

    render(
      <WorkflowTriggersAndSteps
        triggers={triggers}
        steps={[]}
        history={[]}
        timezone="America/Los_Angeles"
      />,
      { wrapper: TestProvider }
    );

    await user.hover(document.querySelector('.euiToolTipAnchor')!);
    jest.runOnlyPendingTimers();

    expect(await screen.findByText('Scheduled')).toBeInTheDocument();
    expect(mockGetWorkflowNextExecutionTime).toHaveBeenCalledWith(
      triggers,
      [],
      'America/Los_Angeles'
    );
  });

  it('should render scheduled label and next execution in tooltip when data is available', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime.bind(jest) });
    const nextExecutionTime = new Date('2025-01-15T11:00:00Z');
    mockGetWorkflowNextExecutionTime.mockReturnValue(nextExecutionTime);
    mockGetFormattedDateTime.mockReturnValue('Jan 15, 2025 11:00 AM');

    const { container } = render(
      <WorkflowTriggersAndSteps
        triggers={[{ type: 'scheduled', with: { every: '5m' } }]}
        steps={[]}
        history={[
          {
            id: 'run-1',
            status: ExecutionStatus.COMPLETED,
            startedAt: '2025-01-15T10:00:00Z',
            finishedAt: '2025-01-15T10:05:00Z',
            duration: 30000,
          },
        ]}
      />,
      { wrapper: TestProvider }
    );

    const anchor = container.querySelector('.euiToolTipAnchor');
    expect(anchor).toBeInTheDocument();
    expect(mockGetFormattedDateTime).not.toHaveBeenCalled();
    await user.hover(anchor!);
    jest.runOnlyPendingTimers();

    expect(await screen.findByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Next execution: Jan 15, 2025 11:00 AM')).toBeInTheDocument();
    expect(mockGetFormattedDateTime).toHaveBeenCalledWith(nextExecutionTime);
  });

  it('should only compute the next execution when the tooltip opens, not on render', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime.bind(jest) });
    mockGetWorkflowNextExecutionTime.mockReturnValue(new Date('2025-01-15T11:00:00Z'));
    mockGetFormattedDateTime.mockReturnValue('Jan 15, 2025 11:00 AM');
    const triggers: WorkflowTrigger[] = [{ type: 'scheduled', with: { every: '5m' } }];
    const steps: Step[] = [];
    const history: WorkflowExecutionHistoryModel[] = [];

    const { rerender } = render(
      <WorkflowTriggersAndSteps triggers={triggers} steps={steps} history={history} />,
      { wrapper: TestProvider }
    );
    rerender(<WorkflowTriggersAndSteps triggers={triggers} steps={steps} history={history} />);
    rerender(<WorkflowTriggersAndSteps triggers={triggers} steps={steps} history={history} />);
    expect(mockGetWorkflowNextExecutionTime).not.toHaveBeenCalled();

    await user.hover(document.querySelector('.euiToolTipAnchor')!);
    jest.runOnlyPendingTimers();

    expect(await screen.findByText('Next execution: Jan 15, 2025 11:00 AM')).toBeInTheDocument();
    expect(mockGetWorkflowNextExecutionTime).toHaveBeenCalledTimes(1);
  });

  it('should not compute the next execution for a scheduled trigger that is only in the overflow popover', () => {
    const triggers: WorkflowTrigger[] = [
      { type: 'manual' },
      { type: 'scheduled', with: { every: '5m' } },
    ];

    render(<WorkflowTriggersAndSteps triggers={triggers} steps={[]} history={[]} />, {
      wrapper: TestProvider,
    });

    expect(mockGetWorkflowNextExecutionTime).not.toHaveBeenCalled();
  });
});
