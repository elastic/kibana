/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { BaseEdge, getBezierPath, Position, type EdgeProps } from '@xyflow/react';
import { useServiceMapHighlight } from '../../shared/service_map/service_map_search_context';
import { useIsServiceMapCallHovered } from '../../shared/service_map/service_map_hover_context';
import { useAdjustedEndpoint } from './get_highlight_offset';
import { FAINT_EDGE_OPACITY } from './constants';

export const ServiceMapEdge = memo(
  ({
    id,
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    style,
    markerEnd,
    markerStart,
    data,
  }: EdgeProps) => {
    const { activeMatchNodeId } = useServiceMapHighlight();
    const adjustEndpoint = useAdjustedEndpoint();
    const isIntraGroup = Boolean(data?.isIntraGroup);
    const isHovered = useIsServiceMapCallHovered(source, target, isIntraGroup);

    // The calls between the services of an open group are faint, until the pointer is on one of the
    // two services, or the call is highlighted (it is of the selected service, or it is selected).
    const isFaint = isIntraGroup && !data?.isHighlighted && !isHovered;

    const sourceHighlighted = Boolean(data?.sourceContextHighlight) || activeMatchNodeId === source;
    const targetHighlighted = Boolean(data?.targetContextHighlight) || activeMatchNodeId === target;

    const { x: sX, y: sY } = sourceHighlighted
      ? adjustEndpoint(source, sourceX, sourceY, targetX, targetY, sourcePosition ?? Position.Right)
      : { x: sourceX, y: sourceY };

    const { x: tX, y: tY } = targetHighlighted
      ? adjustEndpoint(target, targetX, targetY, sourceX, sourceY, targetPosition ?? Position.Left)
      : { x: targetX, y: targetY };

    const [edgePath] = getBezierPath({
      sourceX: sX,
      sourceY: sY,
      sourcePosition,
      targetX: tX,
      targetY: tY,
      targetPosition,
    });

    return (
      <>
        <BaseEdge
          id={id}
          path={edgePath}
          interactionWidth={0}
          style={isFaint ? { ...style, opacity: FAINT_EDGE_OPACITY } : style}
          markerEnd={markerEnd}
          markerStart={markerStart}
          data-test-subj={`serviceMapEdge-${id}`}
        />
        {/* BaseEdge's hit stroke cannot take a test subject. Same 20px width as its default. */}
        <path
          d={edgePath}
          fill="none"
          strokeOpacity={0}
          strokeWidth={20}
          className="react-flow__edge-interaction"
          data-test-subj={`serviceMapEdgeInteraction-${id}-hit`}
        />
      </>
    );
  }
);

ServiceMapEdge.displayName = 'ServiceMapEdge';
