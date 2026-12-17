/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useEuiTheme } from '@elastic/eui';

export type EdgeColorVariant = 'default' | 'highlighted' | 'path';

export const useEdgeColor = (variant: EdgeColorVariant): string => {
  const { euiTheme } = useEuiTheme();

  return variant === 'default' ? euiTheme.colors.borderBaseProminent : euiTheme.colors.primary;
};

const MARKER_ID_PREFIX = 'alertzeroGraphArrow';

export const getMarkerEnd = (variant: EdgeColorVariant): string =>
  `url(#${MARKER_ID_PREFIX}-${variant})`;

interface ArrowMarkerProps {
  id: string;
  color: string;
  width?: number;
  height?: number;
}

const ArrowMarker = ({ id, color, width = 6, height = 4.8 }: ArrowMarkerProps) => (
  <marker
    id={id}
    markerWidth={width * 2.4}
    markerHeight={height * 3}
    viewBox={`${-width * 2} ${-height * 2.5} ${width * 4} ${height * 5}`}
    markerUnits="strokeWidth"
    orient="auto-start-reverse"
    refX="0"
    refY="0"
  >
    <polyline
      strokeLinecap="round"
      strokeLinejoin="round"
      points={`${-width},${-height} 0,0 ${-width},${height} ${-width},${-height}`}
      strokeWidth="1"
      stroke={color}
      fill={color}
    />
  </marker>
);

/** Declares the arrowhead markers the edges reference; render once per canvas. */
export const SvgDefsMarker = () => {
  const defaultColor = useEdgeColor('default');
  const highlightedColor = useEdgeColor('highlighted');
  const pathColor = useEdgeColor('path');

  return (
    <svg css={{ position: 'absolute', width: 0, height: 0 }} aria-hidden="true">
      <defs>
        <ArrowMarker id={`${MARKER_ID_PREFIX}-default`} color={defaultColor} />
        <ArrowMarker id={`${MARKER_ID_PREFIX}-highlighted`} color={highlightedColor} />
        <ArrowMarker id={`${MARKER_ID_PREFIX}-path`} color={pathColor} />
      </defs>
    </svg>
  );
};
