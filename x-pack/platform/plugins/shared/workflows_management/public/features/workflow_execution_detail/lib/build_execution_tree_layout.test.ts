/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowExecutionTreeNode, WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { buildExecutionTreeLayout } from './build_execution_tree_layout';

const run = (
  executionId: string,
  overrides: Partial<WorkflowExecutionTreeVisibleNode> = {}
): WorkflowExecutionTreeVisibleNode => ({
  executionId,
  workflowId: `${executionId}-wf`,
  workflowName: executionId,
  status: ExecutionStatus.COMPLETED,
  ...overrides,
});

describe('buildExecutionTreeLayout', () => {
  const onSelectRun = jest.fn();
  const runs: WorkflowExecutionTreeNode[] = [
    run('root'),
    run('child', { parentExecutionId: 'root', invocation: 'sync' }),
    run('sibling', { parentExecutionId: 'root', invocation: 'async' }),
    run('grandchild', { parentExecutionId: 'child', invocation: 'sync' }),
  ];

  it('should place children below their parent', () => {
    const { nodes } = buildExecutionTreeLayout(runs, 'grandchild', onSelectRun);
    const y = (id: string) => nodes.find((node) => node.id === id)?.position.y ?? NaN;

    expect(y('child')).toBeGreaterThan(y('root'));
    expect(y('grandchild')).toBeGreaterThan(y('child'));
  });

  it('should mark only the current run as current', () => {
    const { nodes } = buildExecutionTreeLayout(runs, 'child', onSelectRun);

    expect(nodes.filter(({ data }) => data.isCurrent).map(({ id }) => id)).toEqual(['child']);
  });

  it('should flag the edges from the top-level run down to the current run', () => {
    const { edges } = buildExecutionTreeLayout(runs, 'grandchild', onSelectRun);
    const onPath = edges.filter(({ data }) => data?.isOnCurrentPath).map(({ id }) => id);

    expect(onPath).toEqual(['root->child', 'child->grandchild']);
  });

  it('should carry how the parent started each run on its edge', () => {
    const { edges } = buildExecutionTreeLayout(runs, 'root', onSelectRun);

    expect(edges.find(({ target }) => target === 'sibling')?.data?.invocation).toBe('async');
    expect(edges.find(({ target }) => target === 'child')?.data?.invocation).toBe('sync');
  });

  it('should connect a hidden run to its parent and children without an invocation', () => {
    const { edges } = buildExecutionTreeLayout(
      [
        run('root'),
        { hidden: true, executionId: 'hidden', parentExecutionId: 'root' },
        run('below', { parentExecutionId: 'hidden', invocation: 'async' }),
      ],
      'below',
      onSelectRun
    );

    expect(edges.map(({ id, data }) => [id, data?.invocation, data?.isOnCurrentPath])).toEqual([
      ['root->hidden', undefined, true],
      ['hidden->below', 'async', true],
    ]);
  });

  it('should not draw an edge to a parent that is not in the tree', () => {
    const { nodes, edges } = buildExecutionTreeLayout(
      [run('orphan', { parentExecutionId: 'missing', invocation: 'sync' })],
      'orphan',
      onSelectRun
    );

    expect(nodes).toHaveLength(1);
    expect(edges).toEqual([]);
  });
});
