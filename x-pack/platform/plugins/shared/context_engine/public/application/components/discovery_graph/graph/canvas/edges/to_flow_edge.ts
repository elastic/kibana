/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Edge } from '@xyflow/react';
import type { DiscoveryEdge } from '../../../types';
import { EDGE_Z_INDEX } from '../../levels';
import {
  EDGE_INTERACTION_WIDTH,
  EDGE_STROKE_WIDTH,
  EDGE_STROKE_WIDTH_HOVER,
} from './edge_constants';

export interface DiscoveryEdgeData extends Record<string, unknown> {
  edge: DiscoveryEdge;
}

export type DiscoveryFlowEdge = Edge<DiscoveryEdgeData> & {
  data: DiscoveryEdgeData;
};

export interface DiscoveryFlowEdgeStyleOptions {
  stroke: string;
  isHovered: boolean;
  ariaLabel: string;
}

export const toFlowEdge = (
  edge: DiscoveryEdge,
  { stroke, isHovered, ariaLabel }: DiscoveryFlowEdgeStyleOptions
): DiscoveryFlowEdge => ({
  id: edge.id,
  source: edge.sourceId,
  target: edge.targetId,
  type: 'simplebezier',
  zIndex: EDGE_Z_INDEX,
  interactionWidth: EDGE_INTERACTION_WIDTH,
  ariaLabel,
  selectable: true,
  data: { edge },
  style: {
    stroke,
    strokeWidth: isHovered ? EDGE_STROKE_WIDTH_HOVER : EDGE_STROKE_WIDTH,
  },
});
