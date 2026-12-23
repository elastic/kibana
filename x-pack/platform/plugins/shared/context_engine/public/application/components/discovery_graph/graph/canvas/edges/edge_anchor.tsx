/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Handle, Position } from '@xyflow/react';
import React from 'react';

// Inline, so it wins over React Flow's `.react-flow__handle-top` position and size rules.
const ANCHOR_STYLE: React.CSSProperties = {
  opacity: 0,
  pointerEvents: 'none',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  width: 1,
  // React Flow anchors a top handle at its top edge, so zero height puts the edge end at the centre.
  height: 0,
  minWidth: 0,
  minHeight: 0,
  border: 'none',
};

/** Edges attach at handles. This invisible one is at the node centre and, in `ConnectionMode.Loose`, is both ends. */
export const EdgeAnchor = (): React.ReactElement => (
  <Handle type="source" position={Position.Top} isConnectable={false} style={ANCHOR_STYLE} />
);
