/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { keys, useEuiTheme } from '@elastic/eui';
import { css, keyframes } from '@emotion/react';
import React, { memo } from 'react';
import { getKindColors } from './discovery_colors';
import {
  CIRCLE_LABEL_WIDTH_RATIO,
  CONTAINER_TITLE_BAND_RATIO,
  COUNT_TSPAN_DY_EM,
  LABEL_CHAR_WIDTH_EM,
  LOADING_BORDER_WORLD_RATIO,
  LOADING_SPIN_MS,
  MAX_LABEL_RADIUS_RATIO,
  STROKE_DASH_WORLD_RATIO,
  STROKE_WORLD_RATIO,
} from './discovery_constants';
import { truncateLabel } from './discovery_labels';
import { WORLD_SIZE } from './pack_discovery_layout';
import type { DiscoveryNode, DiscoveryVisibility } from './discovery_types';

const spin = keyframes({
  from: { transform: 'rotate(0deg)' },
  to: { transform: 'rotate(360deg)' },
});

const shapeOpacity = (visibility: DiscoveryVisibility): number => {
  switch (visibility) {
    case 'visible':
    case 'container':
      return 1;
    case 'dimmed':
      return 0.15;
    case 'hidden':
      return 0;
  }
};

const canInteract = (visibility: DiscoveryVisibility): boolean =>
  visibility === 'visible' || visibility === 'container';

const showsCircleLabel = (visibility: DiscoveryVisibility): boolean =>
  visibility === 'visible' || visibility === 'container';

const circleLabelY = (cy: number, r: number, visibility: DiscoveryVisibility): number =>
  visibility === 'container' ? cy - r + r * CONTAINER_TITLE_BAND_RATIO : cy;

const maxCharsForCircle = (r: number, kind: 'group' | 'type'): number => {
  const fontSize = r * MAX_LABEL_RADIUS_RATIO[kind];
  const labelWidth = 2 * r * CIRCLE_LABEL_WIDTH_RATIO;
  return Math.max(1, Math.floor(labelWidth / (fontSize * LABEL_CHAR_WIDTH_EM)));
};

const interactiveGroupCss = (
  hoverFill: string,
  focusStroke: string,
  visibility: DiscoveryVisibility
) =>
  css({
    outline: 'none',
    cursor: visibility === 'visible' ? 'pointer' : 'default',
    '&:hover [data-dg-shape]': visibility === 'visible' ? { fill: hoverFill } : {},
    '&:focus-visible [data-dg-shape]': {
      stroke: focusStroke,
      strokeWidth: 2,
    },
  });

interface RenderedNode {
  node: DiscoveryNode;
  visibility: DiscoveryVisibility;
}

export interface DiscoveryGraphSvgProps {
  renderedNodes: ReadonlyArray<RenderedNode>;
  loadingNodeId?: string;
  onNodeClick: (node: DiscoveryNode, visibility: DiscoveryVisibility) => void;
}

interface CircleShapeProps {
  node: Extract<DiscoveryNode, { kind: 'group' | 'type' }>;
  visibility: DiscoveryVisibility;
  isLoading: boolean;
  onNodeClick: DiscoveryGraphSvgProps['onNodeClick'];
}

const DiscoveryCircleShape = memo(({ node, visibility, isLoading, onNodeClick }: CircleShapeProps) => {
  const { euiTheme } = useEuiTheme();
  const { cx, cy, r, label } = node;
  const colors = getKindColors(node, euiTheme, visibility);
  const interactive = canInteract(visibility);
  const fontSize = r * MAX_LABEL_RADIUS_RATIO[node.kind];
  const labelY = circleLabelY(cy, r, visibility);
  const count =
    node.kind === 'group' || node.kind === 'type' ? node.count : undefined;
  const displayLabel = truncateLabel(label, maxCharsForCircle(r, node.kind));
  const strokeWidth = r * STROKE_WORLD_RATIO;
  const strokeDash = r * STROKE_DASH_WORLD_RATIO;

  const activate = (): void => {
    if (!interactive) {
      return;
    }
    onNodeClick(node, visibility);
  };

  const shape = (
    <>
      <circle
        data-dg-shape
        cx={cx}
        cy={cy}
        r={r}
        fill={colors.fill}
        stroke={colors.stroke}
        strokeWidth={colors.stroke === undefined ? undefined : strokeWidth}
        strokeDasharray={colors.stroke === undefined ? undefined : `${strokeDash} ${strokeDash}`}
        opacity={shapeOpacity(visibility)}
        style={{
          pointerEvents: interactive ? 'visiblePainted' : 'none',
        }}
      />
      {isLoading ? (
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={euiTheme.colors.primary}
          strokeWidth={r * LOADING_BORDER_WORLD_RATIO}
          strokeDasharray={`${strokeDash} ${strokeDash}`}
          css={css({
            transformOrigin: `${cx}px ${cy}px`,
            animation: `${spin} ${LOADING_SPIN_MS}ms linear infinite`,
            pointerEvents: 'none',
          })}
          data-test-subj="contextDiscoveryBubbleLoading"
        />
      ) : null}
      {showsCircleLabel(visibility) ? (
        <text
          x={cx}
          y={labelY}
          textAnchor="middle"
          dominantBaseline="middle"
          fill={euiTheme.colors.text}
          fontWeight={euiTheme.font.weight.medium}
          style={{
            fontSize,
            pointerEvents: 'none',
          }}
        >
          {displayLabel}
          {count !== undefined ? (
            <tspan x={cx} dy={`${COUNT_TSPAN_DY_EM}em`} style={{ fontSize: '0.75em' }}>
              {count}
            </tspan>
          ) : null}
        </text>
      ) : null}
    </>
  );

  if (!interactive) {
    return (
      <g data-test-subj={`contextDiscoveryNode-${node.kind}`} style={{ pointerEvents: 'none' }}>
        {shape}
      </g>
    );
  }

  return (
    <g
      role="button"
      tabIndex={visibility === 'visible' ? 0 : undefined}
      aria-label={label}
      data-test-subj={`contextDiscoveryNode-${node.kind}`}
      css={interactiveGroupCss(colors.hoverFill, colors.border, visibility)}
      style={{ pointerEvents: 'visiblePainted' }}
      onClick={(event) => {
        event.stopPropagation();
        activate();
      }}
      onKeyDown={(event) => {
        if (event.key === keys.ENTER || event.key === keys.SPACE) {
          event.preventDefault();
          event.stopPropagation();
          activate();
        }
      }}
    >
      {shape}
    </g>
  );
});

DiscoveryCircleShape.displayName = 'DiscoveryCircleShape';

export const DiscoveryGraphSvg = ({
  renderedNodes,
  loadingNodeId,
  onNodeClick,
}: DiscoveryGraphSvgProps) => (
  <svg
    width={WORLD_SIZE}
    height={WORLD_SIZE}
    style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}
  >
    {renderedNodes.map(({ node, visibility }) => {
      if (node.kind !== 'group' && node.kind !== 'type') {
        return null;
      }
      const isLoading = loadingNodeId === node.id;
      return (
        <DiscoveryCircleShape
          key={node.id}
          node={node}
          visibility={visibility}
          isLoading={isLoading}
          onNodeClick={onNodeClick}
        />
      );
    })}
  </svg>
);