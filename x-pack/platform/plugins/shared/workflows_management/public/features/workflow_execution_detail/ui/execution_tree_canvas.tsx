/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, useEuiTheme } from '@elastic/eui';
import type { FitViewOptions, NodeMouseHandler, NodeTypes } from '@xyflow/react';
import {
  Background,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { ExecutionTreeNode } from './execution_tree_node';
import {
  EXECUTION_TREE_NODE_TYPE,
  type ExecutionTreeFlowEdge,
  type ExecutionTreeFlowNode,
} from '../lib/build_execution_tree_layout';

import '@xyflow/react/dist/style.css';

const nodeTypes: NodeTypes = { [EXECUTION_TREE_NODE_TYPE]: ExecutionTreeNode };

// Starts on the current run instead of the whole tree, which can be too small to read.
const getCurrentRunFitView = (currentExecutionId: string): FitViewOptions => ({
  nodes: [{ id: currentExecutionId }],
  minZoom: 0.5,
  maxZoom: 1,
});

const GoToCurrentRunButton = ({ currentExecutionId }: { currentExecutionId: string }) => {
  const { fitView } = useReactFlow();
  return (
    <Panel position="top-right">
      <EuiButtonEmpty
        size="xs"
        iconType="crosshair"
        onClick={() => fitView({ ...getCurrentRunFitView(currentExecutionId), duration: 200 })}
        data-test-subj="executionTreeGoToCurrentRun"
      >
        {i18n.translate('workflows.executionTree.goToCurrentRun', {
          defaultMessage: 'Go to current run',
        })}
      </EuiButtonEmpty>
    </Panel>
  );
};

interface ExecutionTreeCanvasProps {
  nodes: ExecutionTreeFlowNode[];
  edges: ExecutionTreeFlowEdge[];
  currentExecutionId: string;
}

/** Read-only diagram of the runs connected through sub-workflow steps. */
export const ExecutionTreeCanvas = ({
  nodes,
  edges,
  currentExecutionId,
}: ExecutionTreeCanvasProps) => {
  const { euiTheme } = useEuiTheme();

  const styledEdges = useMemo(
    () =>
      edges.map((edge) => ({
        ...edge,
        style: {
          stroke: edge.data?.isOnCurrentPath
            ? euiTheme.colors.primary
            : euiTheme.colors.borderBaseSubdued,
          strokeWidth: edge.data?.isOnCurrentPath ? 2 : 1,
          strokeDasharray: edge.data?.invocation === 'async' ? '6 4' : undefined,
        },
      })),
    [edges, euiTheme]
  );

  // Without a click handler, React Flow turns off pointer events on non-selectable nodes, which
  // also blocks their hover details.
  const handleNodeClick: NodeMouseHandler<ExecutionTreeFlowNode> = (_event, { data }) => {
    if (!data.run.hidden) {
      data.onSelectRun(data.run);
    }
  };

  return (
    <ReactFlowProvider>
      <ReactFlow
        nodes={nodes}
        edges={styledEdges}
        nodeTypes={nodeTypes}
        onNodeClick={handleNodeClick}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={getCurrentRunFitView(currentExecutionId)}
        minZoom={0.1}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
        <GoToCurrentRunButton currentExecutionId={currentExecutionId} />
      </ReactFlow>
    </ReactFlowProvider>
  );
};
