/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NodeProps } from '@xyflow/react';
import React from 'react';
import type { WorkflowExecutionTreeNode, WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionTreeNode } from './execution_tree_node';
import { TestProvider } from '../../../shared/mocks/test_providers';
import type { ExecutionTreeFlowNode } from '../lib/build_execution_tree_layout';

jest.mock('@xyflow/react', () => ({
  ...jest.requireActual('@xyflow/react'),
  Handle: () => null,
}));

const onSelectRun = jest.fn();

const renderNode = (run: WorkflowExecutionTreeNode, isCurrent: boolean) =>
  render(
    <ExecutionTreeNode
      {...({
        data: { run, isCurrent, onSelectRun },
      } as unknown as NodeProps<ExecutionTreeFlowNode>)}
    />,
    { wrapper: TestProvider }
  );

const child: WorkflowExecutionTreeVisibleNode = {
  executionId: 'child-exec',
  workflowId: 'child-wf',
  workflowName: 'Child workflow',
  status: ExecutionStatus.COMPLETED,
  parentExecutionId: 'root-exec',
  parentStepId: 'enrich',
  invocation: 'async',
  duration: 1500,
};

describe('ExecutionTreeNode', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should label the current run', () => {
    renderNode(child, true);

    const nodeElement = screen.getByTestId('executionTreeNode-child-exec');
    expect(nodeElement).toHaveAttribute('data-current-run', 'true');
    expect(nodeElement).toHaveTextContent('Current run');
  });

  it('should not label other runs as current and should tag async runs', () => {
    renderNode(child, false);

    const nodeElement = screen.getByTestId('executionTreeNode-child-exec');
    expect(nodeElement).not.toHaveAttribute('data-current-run');
    expect(nodeElement).not.toHaveTextContent('Current run');
    expect(nodeElement).toHaveTextContent('async');
  });

  it('should show the workflow, the step that started it and how when hovered', async () => {
    renderNode(child, false);

    fireEvent.mouseOver(screen.getByTestId('executionTreeNode-child-exec'));

    const details = await screen.findByTestId('executionTreeNodeDetails');
    await waitFor(() => expect(details).toHaveTextContent('Child workflow (child-wf)'));
    expect(details).toHaveTextContent('Step enrich (async)');
  });

  it('should describe the run to screen readers', () => {
    renderNode(child, false);

    expect(screen.getByRole('button', { name: 'Open run: Child workflow, Success' })).toBe(
      screen.getByTestId('executionTreeNode-child-exec')
    );
  });

  it.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])('should select the run when activated with %s', (_label, key) => {
    renderNode(child, false);

    fireEvent.keyDown(screen.getByTestId('executionTreeNode-child-exec'), { key });

    expect(onSelectRun).toHaveBeenCalledWith(child);
  });

  it('should leave mouse clicks to the canvas', () => {
    renderNode(child, false);

    fireEvent.click(screen.getByTestId('executionTreeNode-child-exec'));

    expect(onSelectRun).not.toHaveBeenCalled();
  });

  it('should show a run the user cannot see as a hidden execution that cannot be selected', () => {
    renderNode({ hidden: true, executionId: 'hidden-exec', parentExecutionId: 'root-exec' }, false);

    const nodeElement = screen.getByTestId('executionTreeNode-hidden-exec');
    expect(nodeElement).toHaveAttribute('data-hidden-run', 'true');
    expect(nodeElement).toHaveTextContent('Hidden execution');
    expect(nodeElement).toHaveTextContent("You don't have privileges to see this execution");
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    fireEvent.click(nodeElement);
    expect(onSelectRun).not.toHaveBeenCalled();
  });
});
