/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { useEuiTheme, useResizeObserver } from '@elastic/eui';
import { useFormatters } from '../../hooks/use_formatters';
import { FunnelFlow } from './funnel_flow';
import type {
  FunnelAlign,
  FunnelNode,
  FunnelOrientation,
  FunnelPart,
  FunnelStep,
} from './funnel_layout';
import { computeFunnelLayout, getDefaultHeight, getMinWidth, toFunnelNode } from './funnel_layout';
import type { FunnelHighlight, FunnelStepText } from './funnel_step_view';
import { FunnelStepView, isStepDimmed } from './funnel_step_view';

/**
 * What was clicked: the bar of a step (`node.series` is `retained`), or what it lost since the previous
 * one (`dropped`). It is the `FunnelElementEvent` of elastic-charts.
 */
export interface FunnelElementEvent {
  type: 'funnelElementEvent';
  node: FunnelNode;
}

export interface FunnelChartProps {
  /** The steps in the order they are taken, each with how many reached it. */
  steps: readonly FunnelStep[];
  /** The steps go left to right, or top to bottom when `vertical`. */
  orientation?: FunnelOrientation;
  /** The edge the bars sit against, `start` by default. */
  align?: FunnelAlign;
  /** Of a horizontal funnel. A vertical one is as tall as its steps need. */
  height?: number;
  /**
   * Makes the bar of each step and what it lost buttons, and is called when one is clicked. It gets a
   * list of one event, as the listeners of elastic-charts do, so that swapping the chart is a change
   * of component.
   */
  onElementClick?: (elements: FunnelElementEvent[]) => void;
  'aria-label': string;
  'data-test-subj'?: string;
}

/**
 * A funnel: one bar for each step with the share that reached it, what it lost on the way as a hatched
 * ghost of the bar before it with the share that is, the biggest loss made to stand out, and a flow
 * that tapers and fades from each bar to the next one.
 *
 * It is as wide as its container and lays itself out again when that changes, so text keeps its
 * size. Where that is less than the funnel needs for its names and numbers to be read, as with many
 * steps, it keeps that width and the container scrolls. The geometry is worked out in
 * `computeFunnelLayout`; the steps are elements placed by it, so they take EUI's theme, tooltips and
 * focus, and the flows between them are one SVG layer under them.
 *
 * It stands in for the `Funnel` of elastic-charts until that is released, and takes its names where
 * it can: `align`, and the node of its click events.
 */
export const FunnelChart = ({
  steps,
  orientation = 'horizontal',
  align = 'start',
  height,
  onElementClick,
  'aria-label': ariaLabel,
  'data-test-subj': dataTestSubj = 'funnelChart',
}: FunnelChartProps) => {
  const { euiTheme } = useEuiTheme();
  const { formatNumber, formatKpiPercent } = useFormatters();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const { width } = useResizeObserver(container);
  const [highlight, setHighlight] = useState<FunnelHighlight | null>(null);

  const chartHeight = height ?? getDefaultHeight(orientation, steps.length);
  const isInteractive = onElementClick !== undefined;
  const color = euiTheme.colors.vis.euiColorVis0;

  const layoutWidth = Math.max(width, getMinWidth(orientation, steps.length));

  const layout = useMemo(
    () =>
      width > 0 && steps.length > 0
        ? computeFunnelLayout({
            steps,
            orientation,
            align,
            width: layoutWidth,
            height: chartHeight,
          })
        : null,
    [steps, orientation, align, width, layoutWidth, chartHeight]
  );

  const texts = useMemo<FunnelStepText[]>(
    () =>
      (layout?.steps ?? []).map((stepLayout) => ({
        value: formatNumber(stepLayout.value),
        ofFirst: formatKpiPercent(stepLayout.ofFirst),
        ofPrevious: formatKpiPercent(stepLayout.ofPrevious),
        dropoff: formatNumber(stepLayout.dropoff),
        dropoffRatio: formatKpiPercent(stepLayout.dropoffRatio),
      })),
    [layout, formatNumber, formatKpiPercent]
  );

  const handleElementClick = useCallback(
    (index: number, part: FunnelPart) => {
      const stepLayout = layout?.steps[index];
      if (stepLayout && onElementClick) {
        onElementClick([{ type: 'funnelElementEvent', node: toFunnelNode(stepLayout, part) }]);
      }
    },
    [layout, onElementClick]
  );

  return (
    <div
      ref={setContainer}
      role="group"
      aria-label={ariaLabel}
      data-test-subj={dataTestSubj}
      css={{ width: '100%', minHeight: chartHeight, overflowX: 'auto' }}
    >
      {layout && (
        <div css={{ position: 'relative', width: layout.width, height: layout.height }}>
          <svg
            width={layout.width}
            height={layout.height}
            aria-hidden="true"
            focusable="false"
            css={{
              position: 'absolute',
              inset: 0,
              overflow: 'visible',
              // Under the steps, which cover all of the chart: only the flows take the pointer back.
              pointerEvents: 'none',
            }}
          >
            {layout.steps.map(({ index, flow }) =>
              flow ? (
                <FunnelFlow
                  key={index}
                  index={index}
                  fill={flow.fill}
                  edges={flow.edges}
                  from={flow.from}
                  to={flow.to}
                  orientation={orientation}
                  color={color}
                  // The flow leaves its step, so it is as far along as the step it leaves.
                  isDimmed={highlight?.part === 'dropoff' || isStepDimmed(highlight, index)}
                  isInteractive={isInteractive}
                  onHighlight={setHighlight}
                  onElementClick={handleElementClick}
                />
              ) : null
            )}
          </svg>
          {layout.steps.map((stepLayout) => (
            <FunnelStepView
              key={stepLayout.index}
              layout={stepLayout}
              text={texts[stepLayout.index]}
              color={color}
              orientation={orientation}
              highlight={highlight}
              isInteractive={isInteractive}
              onHighlight={setHighlight}
              onElementClick={handleElementClick}
            />
          ))}
        </div>
      )}
    </div>
  );
};
