/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Edge, Node } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { dagLayout } from '@kbn/dag-layout';
import type { DagEdge } from '@kbn/dag-layout';
import type { WorkflowExecutionTreeNode, WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';

export const EXECUTION_TREE_NODE_TYPE = 'executionTreeNode';
export const EXECUTION_TREE_NODE_WIDTH = 240;
export const EXECUTION_TREE_NODE_HEIGHT = 64;

export interface ExecutionTreeNodeData extends Record<string, unknown> {
  run: WorkflowExecutionTreeNode;
  isCurrent: boolean;
  onSelectRun: (run: WorkflowExecutionTreeVisibleNode) => void;
}

export interface ExecutionTreeEdgeData extends Record<string, unknown> {
  invocation?: WorkflowExecutionTreeVisibleNode['invocation'];
  /** True for the edges between the top-level run and the current run. */
  isOnCurrentPath: boolean;
}

export type ExecutionTreeFlowNode = Node<ExecutionTreeNodeData, typeof EXECUTION_TREE_NODE_TYPE>;
export type ExecutionTreeFlowEdge = Edge<ExecutionTreeEdgeData>;

/** Positions the runs top to bottom and flags the current run and the path down to it. */
export const buildExecutionTreeLayout = (
  runs: WorkflowExecutionTreeNode[],
  currentExecutionId: string,
  onSelectRun: (run: WorkflowExecutionTreeVisibleNode) => void
): { nodes: ExecutionTreeFlowNode[]; edges: ExecutionTreeFlowEdge[] } => {
  const runsById = new Map(runs.map((run) => [run.executionId, run]));

  const currentPath = new Set<string>();
  let pathRun = runsById.get(currentExecutionId);
  while (pathRun && !currentPath.has(pathRun.executionId)) {
    currentPath.add(pathRun.executionId);
    pathRun = pathRun.parentExecutionId ? runsById.get(pathRun.parentExecutionId) : undefined;
  }

  const dagEdges = runs.flatMap(({ executionId, parentExecutionId }): DagEdge[] =>
    parentExecutionId && runsById.has(parentExecutionId)
      ? [
          {
            id: `${parentExecutionId}->${executionId}`,
            source: parentExecutionId,
            target: executionId,
          },
        ]
      : []
  );
  const { nodes: positionedNodes } = dagLayout(
    runs.map(({ executionId }) => ({
      id: executionId,
      width: EXECUTION_TREE_NODE_WIDTH,
      height: EXECUTION_TREE_NODE_HEIGHT,
    })),
    dagEdges,
    [],
    { direction: 'TB', nodeSep: 32, rankSep: 64 }
  );
  const positionById = new Map(positionedNodes.map((node) => [node.id, node]));

  return {
    nodes: runs.map((run) => ({
      id: run.executionId,
      type: EXECUTION_TREE_NODE_TYPE,
      position: {
        x: positionById.get(run.executionId)?.x ?? 0,
        y: positionById.get(run.executionId)?.y ?? 0,
      },
      data: { run, isCurrent: run.executionId === currentExecutionId, onSelectRun },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      width: EXECUTION_TREE_NODE_WIDTH,
      height: EXECUTION_TREE_NODE_HEIGHT,
      draggable: false,
      connectable: false,
    })),
    edges: dagEdges.map(({ id, source, target }) => {
      const targetRun = runsById.get(target);
      return {
        id,
        source,
        target,
        data: {
          invocation: targetRun && !targetRun.hidden ? targetRun.invocation : undefined,
          isOnCurrentPath: currentPath.has(source) && currentPath.has(target),
        },
      };
    }),
  };
};
