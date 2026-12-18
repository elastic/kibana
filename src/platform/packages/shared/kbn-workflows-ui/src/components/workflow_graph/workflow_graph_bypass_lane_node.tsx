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

// React Flow anchors an edge on the measured box of its handle. The default 6px box sits 3px above
// the 1px lane node (target) and 4px below it (source), so the edges stopped 7px apart. Both
// handles are made size-less (border included: React Flow's CSS gives them a 1px one) and pinned to the node's entry side, so they anchor at one point.
const INVISIBLE_POINT = {
  opacity: 0,
  width: 0,
  height: 0,
  minWidth: 0,
  minHeight: 0,
  border: 0,
  transform: 'none',
} as const;
const ENTRY_POINT_TB = { ...INVISIBLE_POINT, top: 0, bottom: 'auto', left: '50%' } as const;
const ENTRY_POINT_LR = { ...INVISIBLE_POINT, left: 0, right: 'auto', top: '50%' } as const;

/**
 * Invisible layout-only node rendered for the missing branch lane of an `if`
 * step (or the implicit fall-through of a `switch` with no `default`). Its
 * sole purpose is to give dagre a node to place in the empty lane so the graph
 * renders as a balanced fan-out / fan-in diamond.
 *
 * It draws nothing: the edge into it ends, and the edge out of it starts, at the same point
 * (both handles share one point), so each edge keeps its own colour.
 */
function WorkflowGraphBypassLaneNodeInner(props: NodeProps<Node<WorkflowBypassLaneData>>) {
  const { targetPosition = Position.Top, sourcePosition = Position.Bottom } = props;
  const point =
    targetPosition === Position.Left || targetPosition === Position.Right
      ? ENTRY_POINT_LR
      : ENTRY_POINT_TB;

  return (
    <>
      <Handle type="target" position={targetPosition} style={point} />
      <Handle type="source" position={sourcePosition} style={point} />
    </>
  );
}

export const WorkflowGraphBypassLaneNode = memo(WorkflowGraphBypassLaneNodeInner);
