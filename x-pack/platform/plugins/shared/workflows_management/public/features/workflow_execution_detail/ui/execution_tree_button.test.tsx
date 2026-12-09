/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { WorkflowExecutionDto, WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionTreeButton } from './execution_tree_button';
import { useExecutionNavigation } from '../../../hooks/navigation/use_execution_navigation';
import { useExecutionTreeEnabled } from '../../../hooks/use_execution_tree_enabled';
import { useTelemetry } from '../../../hooks/use_telemetry';
import { TestProvider } from '../../../shared/mocks/test_providers';
import { useExecutionTreeCheck } from '../model/use_execution_tree_check';

jest.mock('../../../hooks/use_execution_tree_enabled');
jest.mock('../model/use_execution_tree_check');
jest.mock('../../../hooks/navigation/use_execution_navigation');
jest.mock('../../../hooks/use_telemetry');
jest.mock('./execution_tree_modal', () => ({
  ExecutionTreeModal: ({
    onNavigateToRun,
  }: {
    onNavigateToRun: (run: WorkflowExecutionTreeVisibleNode) => void;
  }) => (
    <button
      type="button"
      data-test-subj="mockExecutionTreeModal"
      onClick={() =>
        onNavigateToRun({
          executionId: 'child-exec',
          workflowId: 'child-wf',
          workflowName: 'Child',
          status: ExecutionStatus.COMPLETED,
        })
      }
    />
  ),
}));

const mockUseExecutionTreeEnabled = useExecutionTreeEnabled as jest.MockedFunction<
  typeof useExecutionTreeEnabled
>;
const mockUseExecutionTreeCheck = useExecutionTreeCheck as jest.MockedFunction<
  typeof useExecutionTreeCheck
>;

describe('ExecutionTreeButton', () => {
  const navigate = jest.fn();
  const telemetry = {
    reportWorkflowExecutionTreeOpened: jest.fn(),
    reportWorkflowExecutionTreeRunOpened: jest.fn(),
  };

  const execution = (status: ExecutionStatus) =>
    ({ id: 'exec-1', workflowId: 'parent-wf', status }) as WorkflowExecutionDto;

  const renderButton = (
    workflowExecution: WorkflowExecutionDto | undefined = execution(ExecutionStatus.COMPLETED)
  ) =>
    render(<ExecutionTreeButton workflowExecution={workflowExecution} />, {
      wrapper: TestProvider,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseExecutionTreeEnabled.mockReturnValue(true);
    mockUseExecutionTreeCheck.mockReturnValue({ hasRelatives: true });
    jest.mocked(useExecutionNavigation).mockReturnValue({ navigate });
    jest
      .mocked(useTelemetry)
      .mockReturnValue(telemetry as unknown as ReturnType<typeof useTelemetry>);
  });

  it('should render nothing and not enable the check when the execution tree is disabled', () => {
    mockUseExecutionTreeEnabled.mockReturnValue(false);

    renderButton();

    expect(screen.queryByTestId('workflowExecutionShowTree')).not.toBeInTheDocument();
    expect(mockUseExecutionTreeCheck).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('should render nothing when the execution has no relatives', () => {
    mockUseExecutionTreeCheck.mockReturnValue({ hasRelatives: false });

    renderButton();

    expect(screen.queryByTestId('workflowExecutionShowTree')).not.toBeInTheDocument();
  });

  it('should render nothing and not enable the check while the execution is loading', () => {
    render(<ExecutionTreeButton workflowExecution={undefined} />, { wrapper: TestProvider });

    expect(screen.queryByTestId('workflowExecutionShowTree')).not.toBeInTheDocument();
    expect(mockUseExecutionTreeCheck).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it.each([
    [ExecutionStatus.RUNNING, true],
    [ExecutionStatus.COMPLETED, false],
  ])('should tell the check whether a %s execution is running', (status, isRunning) => {
    renderButton(execution(status));

    expect(mockUseExecutionTreeCheck).toHaveBeenCalledWith({
      executionId: 'exec-1',
      isRunning,
      enabled: true,
    });
  });

  it('should show an "Open execution tree" button', () => {
    renderButton();

    expect(screen.getByRole('button', { name: 'Open execution tree' })).toBe(
      screen.getByTestId('workflowExecutionShowTree')
    );
  });

  it('should open the tree and report it', () => {
    renderButton();

    fireEvent.click(screen.getByTestId('workflowExecutionShowTree'));

    expect(screen.getByTestId('mockExecutionTreeModal')).toBeInTheDocument();
    expect(telemetry.reportWorkflowExecutionTreeOpened).toHaveBeenCalledWith({
      executionId: 'exec-1',
    });
  });

  it('should navigate to a run selected in the tree and report it', () => {
    renderButton();
    fireEvent.click(screen.getByTestId('workflowExecutionShowTree'));

    fireEvent.click(screen.getByTestId('mockExecutionTreeModal'));

    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ executionId: 'child-exec' }));
    expect(telemetry.reportWorkflowExecutionTreeRunOpened).toHaveBeenCalledWith({
      executionId: 'child-exec',
      sameWorkflow: false,
    });
  });
});
