/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CSSObject } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import type { DiscoveryFlowNode } from '../to_flow_node';
import { ShapeNodeBase, type ShapeStyle } from './shape_node_base';

const DIAMOND_STYLE: ShapeStyle = {
  backgroundAlpha: 0.14,
  hoverBackgroundAlpha: 0.26,
  borderAlpha: 0.75,
  labelFontScale: 'xs',
};

// A square rotated 45deg whose corners touch the node box.
const DIAMOND_GEOMETRY_CSS: CSSObject = {
  position: 'absolute',
  inset: 0,
  margin: 'auto',
  width: `${Math.SQRT1_2 * 100}%`,
  height: `${Math.SQRT1_2 * 100}%`,
  transform: 'rotate(45deg)',
};

const DiamondNodeComponent = (props: NodeProps<DiscoveryFlowNode>): React.ReactElement => (
  <ShapeNodeBase {...props} shapeStyle={DIAMOND_STYLE} shapeCss={DIAMOND_GEOMETRY_CSS} />
);

export const DiamondNode = memo(DiamondNodeComponent);

DiamondNode.displayName = 'DiamondNode';
