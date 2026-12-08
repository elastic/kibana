/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useMemo } from 'react';
import type { NodeShapeId } from '../../settings/types';
import { getShapePath } from './shape_path';

interface NodeShapeProps {
  shape: NodeShapeId;
  fill: string;
  fillOpacity: number;
  hoverFillOpacity?: number;
  stroke: string;
  strokeWidth: number;
  interactive: boolean;
  className?: string;
  seed?: string;
  blobLobes?: number;
  blobIrregularity?: number;
  blobAngleJitter?: number;
  blobRipples?: number;
  blobSmoothness?: number;
  blobSeed?: number;
}

export const NodeShape = ({
  shape,
  fill,
  fillOpacity,
  hoverFillOpacity,
  stroke,
  strokeWidth,
  interactive,
  className,
  seed,
  blobLobes,
  blobIrregularity,
  blobAngleJitter,
  blobRipples,
  blobSmoothness,
  blobSeed,
}: NodeShapeProps): React.ReactElement => {
  const pointerEvents = interactive ? 'visiblePainted' : 'none';
  const pathD = useMemo(
    () =>
      getShapePath(shape, {
        seed,
        blobLobes,
        blobIrregularity,
        blobAngleJitter,
        blobRipples,
        blobSmoothness,
        blobSeed,
      }),
    [
      shape,
      seed,
      blobLobes,
      blobIrregularity,
      blobAngleJitter,
      blobRipples,
      blobSmoothness,
      blobSeed,
    ]
  );
  const resolvedStroke = strokeWidth > 0 ? stroke : 'none';

  const svgCss = css(
    {
      width: '100%',
      height: '100%',
      display: 'block',
      pointerEvents,
      overflow: 'visible',
    },
    interactive &&
      hoverFillOpacity !== undefined && {
        '&:hover .discovery-graph-node-shape-fill': {
          fillOpacity: hoverFillOpacity,
        },
      }
  );

  return (
    <svg viewBox="0 0 100 100" className={className} css={svgCss} aria-hidden>
      <path
        className="discovery-graph-node-shape-fill"
        d={pathD}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={resolvedStroke}
        strokeWidth={strokeWidth}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};
