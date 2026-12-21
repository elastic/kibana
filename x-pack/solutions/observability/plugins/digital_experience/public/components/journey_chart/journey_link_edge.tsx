/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import type { Edge, EdgeProps } from '@xyflow/react';
import { BaseEdge, getBezierPath } from '@xyflow/react';
import { JOURNEY_DIMMED_OPACITY } from './journey_card_node';

export interface JourneyLinkData extends Record<string, unknown> {
  /** As thick as the sessions that took the link, on the scale of the whole chart. */
  thickness: number;
  /** The color of the kind of place the sessions came from. */
  color: string;
  /** What the link is in words, read by screen readers from the node of this id. */
  label: string;
  labelId: string;
  /** On the node or the link under the pointer. */
  isHighlighted: boolean;
  /** Not on it, while the pointer is on something. */
  isDimmed: boolean;
}

export type JourneyLinkEdgeType = Edge<JourneyLinkData, 'journeyLink'>;

/**
 * The sessions that went from a node to another, as a curve as thick as they are many, in the color of
 * the kind of place they came from.
 */
export const JourneyLinkEdge = memo(
  ({
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    data,
  }: EdgeProps<JourneyLinkEdgeType>) => {
    if (!data) {
      return null;
    }
    const { thickness, color, label, labelId, isHighlighted, isDimmed } = data;
    const [path] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });

    return (
      <>
        <desc id={labelId}>{label}</desc>
        <g
          data-test-subj={`journeyChartLink-${id}`}
          aria-hidden="true"
          style={{ opacity: isDimmed ? JOURNEY_DIMMED_OPACITY : 1 }}
        >
          <BaseEdge
            id={id}
            path={path}
            interactionWidth={thickness + 8}
            style={{
              stroke: color,
              strokeOpacity: isHighlighted ? 0.7 : 0.3,
              strokeWidth: thickness,
            }}
          />
        </g>
      </>
    );
  }
);

JourneyLinkEdge.displayName = 'JourneyLinkEdge';
