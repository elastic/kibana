/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { Handle, Position } from '@xyflow/react';
import React from 'react';

const anchorCss = css({
  // `&&` outranks React Flow's `.react-flow__handle-top { top: 0 }` and its size rules.
  '&&': {
    opacity: 0,
    pointerEvents: 'none',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: 1,
    height: 1,
    minWidth: 0,
    minHeight: 0,
    border: 'none',
  },
});

/** Edges attach at handles. This invisible one is at the node centre and, in `ConnectionMode.Loose`, is both ends. */
export const EdgeAnchor = (): React.ReactElement => (
  <Handle type="source" position={Position.Top} isConnectable={false} css={anchorCss} />
);
