/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, getStraightPath } from '@xyflow/react';
import type { Edge, EdgeProps } from '@xyflow/react';
import { css } from '@emotion/react';
import { useEuiTheme } from '@elastic/eui';
import { getMarkerEnd, useEdgeColor } from './edge_markers';
import type { CanvasEdgeState } from './types';

export interface DefaultEdgeData extends Record<string, unknown> {
  state?: CanvasEdgeState;
  highlighted?: boolean;
  label?: string;
  showArrow?: boolean;
  /** An edge to a side note (`CanvasNode.asideOf`): a straight, dotted line without arrowhead, whatever its state. */
  aside?: boolean;
}

export type DefaultEdgeType = Edge<DefaultEdgeData, 'default'>;

const ASIDE_DASH = '2 6';

const DASH_BY_STATE: Record<CanvasEdgeState, string | undefined> = {
  completed: undefined,
  pending: '2 6',
  skipped: '6 4',
};

export const DefaultEdge = memo(
  ({
    id,
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    data,
  }: EdgeProps<DefaultEdgeType>) => {
    const { euiTheme } = useEuiTheme();
    const {
      state = 'completed',
      highlighted = false,
      label,
      showArrow = true,
      aside = false,
    } = data ?? {};
    const variant = highlighted ? 'highlighted' : 'default';
    const stroke = useEdgeColor(variant);

    const [path, labelX, labelY] = aside
      ? getStraightPath({ sourceX, sourceY, targetX, targetY })
      : getSmoothStepPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          borderRadius: 15,
        });

    return (
      <>
        <BaseEdge
          id={id}
          path={path}
          interactionWidth={0}
          markerEnd={showArrow && !aside ? getMarkerEnd(variant) : undefined}
          strokeDasharray={aside ? ASIDE_DASH : DASH_BY_STATE[state]}
          data-test-subj="alertzeroGraphEdge"
          data-edge-state={state}
          data-edge-highlighted={highlighted}
          data-edge-aside={aside}
          css={css`
            stroke: ${stroke};
            stroke-width: ${highlighted ? 2 : 1}px;
          `}
        />
        {label ? (
          <EdgeLabelRenderer>
            <div
              data-test-subj="alertzeroGraphEdgeLabel"
              css={css`
                position: absolute;
                transform: translate(-50%, -50%) translate(${labelX}px, ${labelY}px);
                padding: 0 ${euiTheme.size.xs};
                border-radius: ${euiTheme.border.radius.medium};
                background-color: ${euiTheme.colors.backgroundBasePlain};
                color: ${euiTheme.colors.textSubdued};
                font-size: ${euiTheme.size.m};
                white-space: nowrap;
                pointer-events: none;
              `}
            >
              {label}
            </div>
          </EdgeLabelRenderer>
        ) : null}
      </>
    );
  }
);

DefaultEdge.displayName = 'DefaultEdge';
