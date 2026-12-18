/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { WorkflowExecutionTreeDto, WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionTreeModal } from './execution_tree_modal';
import { TestProvider } from '../../../shared/mocks/test_providers';
import type { ExecutionTreeFlowNode } from '../lib/build_execution_tree_layout';
import { useExecutionTree } from '../model/use_execution_tree';

jest.mock('../model/use_execution_tree');
const mockUseExecutionTree = useExecutionTree as jest.MockedFunction<typeof useExecutionTree>;

jest.mock('./execution_tree_canvas', () => ({
  ExecutionTreeCanvas: ({ nodes }: { nodes: ExecutionTreeFlowNode[] }) => (
    <>
      {nodes.map(({ id, data }) => (
        <button
          key={id}
          type="button"
          data-test-subj={`mockNode-${id}`}
          data-current={String(data.isCurrent)}
          onClick={() => !data.run.hidden && data.onSelectRun(data.run)}
        >
          {id}
        </button>
      ))}
    </>
  ),
}));

const node = (
  executionId: string,
  parentExecutionId?: string
): WorkflowExecutionTreeVisibleNode => ({
  executionId,
  workflowId: `${executionId}-wf`,
  workflowName: executionId,
  status: ExecutionStatus.COMPLETED,
  ...(parentExecutionId ? { parentExecutionId, invocation: 'sync' as const } : {}),
});

const tree = (overrides: Partial<WorkflowExecutionTreeDto> = {}): WorkflowExecutionTreeDto => ({
  rootExecutionId: 'root',
  nodes: [node('root'), node('child', 'root')],
  truncated: false,
  ...overrides,
});

describe('ExecutionTreeModal', () => {
  const onClose = jest.fn();
  const onNavigateToRun = jest.fn();

  const renderModal = () =>
    render(
      <ExecutionTreeModal
        executionId="child"
        onClose={onClose}
        onNavigateToRun={onNavigateToRun}
      />,
      { wrapper: TestProvider }
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseExecutionTree.mockReturnValue({ tree: tree(), isLoading: false, error: null });
  });

  it('should mark the run it was opened from as current', () => {
    renderModal();

    expect(screen.getByTestId('mockNode-child')).toHaveAttribute('data-current', 'true');
    expect(screen.getByTestId('mockNode-root')).toHaveAttribute('data-current', 'false');
  });

  it('should close and navigate when another run is selected', () => {
    renderModal();

    fireEvent.click(screen.getByTestId('mockNode-root'));

    expect(onClose).toHaveBeenCalled();
    expect(onNavigateToRun).toHaveBeenCalledWith(expect.objectContaining({ executionId: 'root' }));
  });

  it('should only close when the current run is selected', () => {
    renderModal();

    fireEvent.click(screen.getByTestId('mockNode-child'));

    expect(onClose).toHaveBeenCalled();
    expect(onNavigateToRun).not.toHaveBeenCalled();
  });

  it('should warn when the tree has more runs than it shows', () => {
    mockUseExecutionTree.mockReturnValue({
      tree: tree({ truncated: true }),
      isLoading: false,
      error: null,
    });

    renderModal();

    expect(screen.getByTestId('workflowExecutionTreeTruncated')).toBeInTheDocument();
  });

  it('should show an error when the tree cannot be loaded', () => {
    mockUseExecutionTree.mockReturnValue({
      tree: undefined,
      isLoading: false,
      error: new Error('boom'),
    });

    renderModal();

    expect(screen.getByTestId('workflowExecutionTreeError')).toBeInTheDocument();
  });
});
