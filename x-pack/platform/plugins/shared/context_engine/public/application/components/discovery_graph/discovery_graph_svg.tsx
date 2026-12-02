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
  CONTAINER_TITLE_BAND_RATIO,
  KI_LABEL_CHAR_WIDTH_EM,
  KI_LABEL_FONT_RATIO,
  KI_LABEL_OFFSET_BELOW_RATIO,
  KI_MIN_ON_SCREEN_LABEL_PX,
  KI_RECT_HEIGHT_RATIO,
  KI_RECT_WIDTH_RATIO,
  KI_CORNER_RADIUS_RATIO,
  COUNT_TSPAN_DY_EM,
  LOADING_BORDER_SCREEN_PX,
  LOADING_SPIN_MS,
  MAX_LABEL_RADIUS_RATIO,
  MIN_ON_SCREEN_LABEL_PX,
  OPACITY_TRANSITION_MS,
  STROKE_DASH_SCREEN_PX,
  STROKE_SCREEN_PX,
  TARGET_LABEL_SCREEN_PX,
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
    case 'preview':
      return 1;
    case 'dimmed':
      return 0.15;
    case 'hidden':
      return 0;
  }
};

const canInteract = (node: DiscoveryNode, visibility: DiscoveryVisibility): boolean =>
  node.kind !== 'kiSlot' && (visibility === 'visible' || visibility === 'container');

const showsCircleLabel = (visibility: DiscoveryVisibility): boolean =>
  visibility === 'visible' || visibility === 'container';

const showsKiLabel = (node: DiscoveryNode, visibility: DiscoveryVisibility): boolean =>
  node.kind === 'ki' && showsCircleLabel(visibility);

const circleLabelY = (cy: number, r: number, visibility: DiscoveryVisibility): number =>
  visibility === 'container' ? cy - r + r * CONTAINER_TITLE_BAND_RATIO : cy;

const labelOpacityCss = (maxFontPx: number, minScreenPx: number) =>
  css({
    opacity: `clamp(0, calc(var(--dg-zoom, 1) * ${maxFontPx}px - ${minScreenPx}px), 1)`,
    transition: `opacity ${OPACITY_TRANSITION_MS}ms ease`,
  });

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
      strokeWidth: `calc(2px / var(--dg-zoom, 1))`,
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
  const interactive = canInteract(node, visibility);
  const maxFontPx = r * MAX_LABEL_RADIUS_RATIO[node.kind];
  const labelY = circleLabelY(cy, r, visibility);
  const count =
    node.kind === 'group' || node.kind === 'type' ? node.count : undefined;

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
        strokeWidth={colors.stroke === undefined ? undefined : `calc(${STROKE_SCREEN_PX}px / var(--dg-zoom, 1))`}
        strokeDasharray={
          colors.stroke === undefined
            ? undefined
            : `calc(${STROKE_DASH_SCREEN_PX}px / var(--dg-zoom, 1))`
        }
        opacity={shapeOpacity(visibility)}
        style={{
          transition: `opacity ${OPACITY_TRANSITION_MS}ms ease`,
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
          strokeWidth={`calc(${LOADING_BORDER_SCREEN_PX}px / var(--dg-zoom, 1))`}
          strokeDasharray={`calc(${STROKE_DASH_SCREEN_PX}px / var(--dg-zoom, 1))`}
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
          css={labelOpacityCss(maxFontPx, MIN_ON_SCREEN_LABEL_PX)}
          style={{
            fontSize: `min(calc(${TARGET_LABEL_SCREEN_PX[node.kind]}px / var(--dg-zoom, 1)), ${maxFontPx}px)`,
            pointerEvents: 'none',
          }}
        >
          {label}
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

interface KiShapeProps {
  node: Extract<DiscoveryNode, { kind: 'ki' | 'kiSlot' }>;
  visibility: DiscoveryVisibility;
  isLoading: boolean;
  onNodeClick: DiscoveryGraphSvgProps['onNodeClick'];
}

const DiscoveryKiShape = memo(({ node, visibility, isLoading, onNodeClick }: KiShapeProps) => {
  const { euiTheme } = useEuiTheme();
  const { cx, cy, r, label } = node;
  const colors = getKindColors(node, euiTheme, visibility);
  const interactive = canInteract(node, visibility);
  const rectWidth = r * KI_RECT_WIDTH_RATIO;
  const rectHeight = r * KI_RECT_HEIGHT_RATIO;
  const rectX = cx - rectWidth / 2;
  const rectY = cy - rectHeight / 2;
  const fontPx = r * KI_LABEL_FONT_RATIO;
  const maxChars = Math.max(
    1,
    Math.floor((r * KI_RECT_WIDTH_RATIO) / (fontPx * KI_LABEL_CHAR_WIDTH_EM))
  );
  const labelY = cy + (r * KI_RECT_HEIGHT_RATIO) / 2 + r * KI_LABEL_OFFSET_BELOW_RATIO;

  const activate = (): void => {
    if (!interactive) {
      return;
    }
    onNodeClick(node, visibility);
  };

  const shape = (
    <>
      <rect
        data-dg-shape
        x={rectX}
        y={rectY}
        width={rectWidth}
        height={rectHeight}
        rx={r * KI_CORNER_RADIUS_RATIO}
        fill={colors.fill}
        opacity={shapeOpacity(visibility)}
        style={{
          transition: `opacity ${OPACITY_TRANSITION_MS}ms ease`,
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
          strokeWidth={`calc(${LOADING_BORDER_SCREEN_PX}px / var(--dg-zoom, 1))`}
          strokeDasharray={`calc(${STROKE_DASH_SCREEN_PX}px / var(--dg-zoom, 1))`}
          css={css({
            transformOrigin: `${cx}px ${cy}px`,
            animation: `${spin} ${LOADING_SPIN_MS}ms linear infinite`,
            pointerEvents: 'none',
          })}
          data-test-subj="contextDiscoveryBubbleLoading"
        />
      ) : null}
      {showsKiLabel(node, visibility) ? (
        <text
          x={cx}
          y={labelY}
          textAnchor="middle"
          dominantBaseline="hanging"
          fill={euiTheme.colors.text}
          fontWeight={euiTheme.font.weight.medium}
          css={labelOpacityCss(fontPx, KI_MIN_ON_SCREEN_LABEL_PX)}
          style={{
            fontSize: `${fontPx}px`,
            pointerEvents: 'none',
          }}
        >
          {truncateLabel(label, maxChars)}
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

DiscoveryKiShape.displayName = 'DiscoveryKiShape';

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
      const isLoading = loadingNodeId === node.id;
      if (node.kind === 'group' || node.kind === 'type') {
        return (
          <DiscoveryCircleShape
            key={node.id}
            node={node}
            visibility={visibility}
            isLoading={isLoading}
            onNodeClick={onNodeClick}
          />
        );
      }
      return (
        <DiscoveryKiShape
          key={node.id}
          visibility={visibility}
          node={node}
          isLoading={isLoading}
          onNodeClick={onNodeClick}
        />
      );
    })}
  </svg>
);