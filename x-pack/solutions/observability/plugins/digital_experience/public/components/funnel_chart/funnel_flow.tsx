/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useGeneratedHtmlId } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import type { FunnelOrientation, FunnelPart } from './funnel_layout';
import type { FunnelHighlight } from './funnel_step_view';
import { DIMMED_OPACITY } from './funnel_step_view';

export interface FunnelFlowProps {
  /** The index of the step the flow leaves. */
  index: number;
  /** The path of the whole flow, and of its edges that are not on the line the bars sit on. */
  fill: string;
  edges: string;
  /** Where along the steps the flow starts and ends, which is where it fades from and to. */
  from: number;
  to: number;
  orientation: FunnelOrientation;
  color: string;
  isDimmed: boolean;
  isInteractive: boolean;
  onHighlight: (highlight: FunnelHighlight | null) => void;
  onElementClick: (index: number, part: FunnelPart) => void;
}

/** How solid the flow is where it leaves a bar and where it reaches the next one. */
const FILL_OPACITY = { start: 0.5, end: 0.12 } as const;
const EDGE_OPACITY = { start: 0.95, end: 0.35 } as const;
const STROKE_WIDTH = 2;

/**
 * The flow from the bar of a step to the bar of the next one, as thick as each at its end. It fades
 * as it goes, so that the eye follows what is left of the sessions and not the ribbon. It is a
 * picture for the pointer: the steps have the buttons that the keyboard and screen readers use, so
 * a click on the flow counts as one on the step it leaves.
 */
export const FunnelFlow = ({
  index,
  fill,
  edges,
  from,
  to,
  orientation,
  color,
  isDimmed,
  isInteractive,
  onHighlight,
  onElementClick,
}: FunnelFlowProps) => {
  const id = useGeneratedHtmlId({ prefix: 'funnelFlow' });
  const fillId = `${id}-fill`;
  const edgeId = `${id}-edge`;
  // The gradient follows the steps, so it is horizontal when they go right and vertical when they go down.
  const vector =
    orientation === 'vertical'
      ? { x1: 0, x2: 0, y1: from, y2: to }
      : { x1: from, x2: to, y1: 0, y2: 0 };

  return (
    <g
      aria-hidden="true"
      data-test-subj={`funnelChartFlow-${index}`}
      style={{ opacity: isDimmed ? DIMMED_OPACITY : 1 }}
    >
      <defs>
        {(
          [
            [fillId, FILL_OPACITY],
            [edgeId, EDGE_OPACITY],
          ] as const
        ).map(([gradientId, opacity]) => (
          <linearGradient
            key={gradientId}
            id={gradientId}
            gradientUnits="userSpaceOnUse"
            {...vector}
          >
            <stop offset="0" stopColor={color} stopOpacity={opacity.start} />
            <stop offset="1" stopColor={color} stopOpacity={opacity.end} />
          </linearGradient>
        ))}
      </defs>
      <path
        d={fill}
        fill={`url(#${fillId})`}
        stroke="none"
        data-test-subj={`funnelChartFlowArea-${index}`}
        // The layer ignores the pointer, so that it does not cover the steps; the flow takes it back.
        style={{ pointerEvents: 'all', cursor: isInteractive ? 'pointer' : 'default' }}
        onMouseEnter={() => onHighlight({ index, part: 'step' })}
        onMouseLeave={() => onHighlight(null)}
        // A chart that cannot be clicked has no click to report: it would count as a selected step.
        {...(isInteractive
          ? {
              onClick: () => onElementClick(index, 'step'),
              ...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_FUNNEL_STEP,
                element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.FUNNEL_STEP,
              }),
            }
          : {})}
      />
      <path d={edges} fill="none" stroke={`url(#${edgeId})`} strokeWidth={STROKE_WIDTH} />
    </g>
  );
};
