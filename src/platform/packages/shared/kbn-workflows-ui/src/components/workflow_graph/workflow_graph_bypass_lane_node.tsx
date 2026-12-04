/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import React, { memo } from 'react';
import type { WorkflowBypassLaneData } from './workflow_node_data';

/**
 * Invisible layout-only node rendered for the missing branch lane of an `if`
 * step (or the implicit fall-through of a `switch` with no `default`). Its
 * sole purpose is to give dagre a node to place in the empty lane so the graph
 * renders as a balanced fan-out / fan-in diamond.
 *
 * It draws nothing: the edge into it ends, and the edge out of it starts, at the same point
 * (see the lane's handles in `useWorkflowLayout`), so each edge keeps its own colour.
 */
function WorkflowGraphBypassLaneNodeInner(props: NodeProps<Node<WorkflowBypassLaneData>>) {
  const { targetPosition = Position.Top, sourcePosition = Position.Bottom } = props;

  return (
    <>
      <Handle type="target" position={targetPosition} style={{ opacity: 0 }} />
      <Handle type="source" position={sourcePosition} style={{ opacity: 0 }} />
    </>
  );
}

export const WorkflowGraphBypassLaneNode = memo(WorkflowGraphBypassLaneNodeInner);
