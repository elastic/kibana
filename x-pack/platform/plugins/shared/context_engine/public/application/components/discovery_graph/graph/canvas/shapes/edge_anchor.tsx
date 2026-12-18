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
});

/** React Flow only draws an edge between nodes with handles. The edge geometry is ours, so these stay invisible. */
export const EdgeAnchor = (): React.ReactElement => (
  <>
    <Handle type="source" position={Position.Top} isConnectable={false} css={anchorCss} />
    <Handle type="target" position={Position.Top} isConnectable={false} css={anchorCss} />
  </>
);
