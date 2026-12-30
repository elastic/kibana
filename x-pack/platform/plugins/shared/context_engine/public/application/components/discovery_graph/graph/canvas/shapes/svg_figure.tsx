/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { FigureShape } from './shape_figure';

export interface SvgFigureProps {
  shape: FigureShape;
  color: string;
  x: number;
  y: number;
  /** Side of the square box, in SVG user units. */
  size: number;
}

/** SVG counterpart of `ShapeFigure`, for surfaces that cannot render HTML. */
export const SvgFigure = ({ shape, color, x, y, size }: SvgFigureProps): React.ReactElement => {
  const radius = size / 2;
  const centerX = x + radius;
  const centerY = y + radius;

  if (shape === 'circle') {
    return <circle cx={centerX} cy={centerY} r={radius} fill={color} />;
  }

  return (
    <polygon
      points={`${centerX},${y} ${x + size},${centerY} ${centerX},${y + size} ${x},${centerY}`}
      fill={color}
    />
  );
};
