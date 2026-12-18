/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { WorkflowExecutionTreeNode } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionTreeCanvas } from './execution_tree_canvas';
import { TestProvider } from '../../../shared/mocks/test_providers';
import { buildExecutionTreeLayout } from '../lib/build_execution_tree_layout';

// jsdom lacks the browser APIs React Flow uses to measure and zoom the canvas.
beforeAll(() => {
  global.ResizeObserver = jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }));
  global.DOMMatrixReadOnly = jest
    .fn()
    .mockImplementation(() => ({ m22: 1 })) as unknown as typeof DOMMatrixReadOnly;
  Object.defineProperties(HTMLElement.prototype, {
    offsetHeight: { configurable: true, get: () => 64 },
    offsetWidth: { configurable: true, get: () => 240 },
  });
});

const runs: WorkflowExecutionTreeNode[] = [
  {
    executionId: 'root',
    workflowId: 'root-wf',
    workflowName: 'Root workflow',
    status: ExecutionStatus.COMPLETED,
  },
  { hidden: true, executionId: 'hidden', parentExecutionId: 'root' },
  {
    executionId: 'child',
    workflowId: 'child-wf',
    workflowName: 'Child workflow',
    status: ExecutionStatus.COMPLETED,
    parentExecutionId: 'root',
    invocation: 'sync',
  },
];

describe('ExecutionTreeCanvas', () => {
  const onSelectRun = jest.fn();

  const renderCanvas = () => {
    const { nodes, edges } = buildExecutionTreeLayout(runs, 'root', onSelectRun);
    render(<ExecutionTreeCanvas nodes={nodes} edges={edges} currentExecutionId="root" />, {
      wrapper: TestProvider,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should keep the runs clickable and hoverable', () => {
    renderCanvas();

    const nodeWrapper = screen.getByTestId('executionTreeNode-child').closest('.react-flow__node');
    expect(nodeWrapper).toHaveStyle({ pointerEvents: 'all' });
  });

  it('should select a run once when it is clicked', () => {
    renderCanvas();

    fireEvent.click(screen.getByTestId('executionTreeNode-child'));

    expect(onSelectRun).toHaveBeenCalledTimes(1);
    expect(onSelectRun).toHaveBeenCalledWith(expect.objectContaining({ executionId: 'child' }));
  });

  it('should not select a hidden run when it is clicked', () => {
    renderCanvas();

    fireEvent.click(screen.getByTestId('executionTreeNode-hidden'));

    expect(onSelectRun).not.toHaveBeenCalled();
  });
});
