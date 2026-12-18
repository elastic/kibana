/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { BaseEdge, getSmoothStepPath, type Edge, type EdgeProps } from '@xyflow/react';
import { HYPOTHESIS_TREE_ROW_GAP } from './layout_hypothesis_graph';

export interface HypothesisTreeEdgeData extends Record<string, unknown> {
  /**
   * Which end the horizontal run hugs: edges fanning out of one node share a run just below it,
   * and edges converging on one node share a run just above it, whatever their other ends' heights.
   */
  busAnchor: 'source' | 'target';
}

export type HypothesisTreeFlowEdge = Edge<HypothesisTreeEdgeData, 'hypothesisTree'>;

const CORNER_RADIUS = 18;

/**
 * Orthogonal connector with rounded elbows. The horizontal run sits in the row gap next to its
 * anchor rather than halfway down a multi-row span, so it never cuts through a card.
 */
const HypothesisTreeEdgeComponent = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps<HypothesisTreeFlowEdge>): React.ReactElement => {
  const halfGap = Math.min(Math.abs(targetY - sourceY) / 2, HYPOTHESIS_TREE_ROW_GAP / 2);
  const [path] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: CORNER_RADIUS,
    centerY: data?.busAnchor === 'target' ? targetY - halfGap : sourceY + halfGap,
  });

  return <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />;
};

export const HypothesisTreeEdge = memo(HypothesisTreeEdgeComponent);
