/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSimpleBezierPath } from '@xyflow/react';

interface FlowCenter {
  cx: number;
  cy: number;
}

const measurePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');

/** Point `distance` flow units along the `simplebezier` edge from its source, capped at its midpoint. */
export const getEdgeLabelFlowPosition = (
  { cx: sourceX, cy: sourceY }: FlowCenter,
  { cx: targetX, cy: targetY }: FlowCenter,
  distance: number
): { x: number; y: number } => {
  const [path] = getSimpleBezierPath({ sourceX, sourceY, targetX, targetY });
  measurePath.setAttribute('d', path);
  const { x, y } = measurePath.getPointAtLength(
    Math.min(distance, measurePath.getTotalLength() / 2)
  );
  return { x, y };
};
