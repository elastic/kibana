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

const CIRCLE_STYLE: ShapeStyle = {
  backgroundAlpha: 0.06,
  hoverBackgroundAlpha: 0.12,
  borderAlpha: 0.55,
  labelFontScale: 's',
};

const CIRCLE_GEOMETRY_CSS: CSSObject = { width: '100%', height: '100%', borderRadius: '50%' };

const CircleNodeComponent = (props: NodeProps<DiscoveryFlowNode>): React.ReactElement => (
  <ShapeNodeBase {...props} shapeStyle={CIRCLE_STYLE} shapeCss={CIRCLE_GEOMETRY_CSS} />
);

export const CircleNode = memo(CircleNodeComponent);

CircleNode.displayName = 'CircleNode';
