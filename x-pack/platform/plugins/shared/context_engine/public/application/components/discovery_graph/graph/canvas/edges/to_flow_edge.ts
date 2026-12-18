/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type Edge, MarkerType } from '@xyflow/react';
import type { DiscoveryEdge } from '../../../types';
import { LEVELS } from '../../levels';

export interface DiscoveryEdgeData extends Record<string, unknown> {
  edge: DiscoveryEdge;
}

export type DiscoveryFlowEdge = Edge<DiscoveryEdgeData, 'ki'> & { data: DiscoveryEdgeData };

const MARKER_SIZE = 4;

export const toFlowEdge = (edge: DiscoveryEdge, color: string): DiscoveryFlowEdge => ({
  id: edge.id,
  source: edge.sourceId,
  target: edge.targetId,
  type: 'ki',
  zIndex: LEVELS.ki.depth,
  selectable: false,
  focusable: false,
  data: { edge },
  markerEnd: {
    type: MarkerType.ArrowClosed,
    color,
    width: MARKER_SIZE,
    height: MARKER_SIZE,
  },
});
