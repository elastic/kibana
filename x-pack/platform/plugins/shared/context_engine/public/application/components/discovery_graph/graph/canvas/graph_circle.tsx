/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { keys, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { memo } from 'react';
import {
  CONTAINER_TITLE_BAND_RATIO,
  COUNT_FONT_SIZE_EM,
  COUNT_TSPAN_DY_EM,
  LABEL_GAP_BELOW_RATIO,
  STROKE_DASH_WORLD_RATIO,
  STROKE_WORLD_RATIO,
} from '../../constants';
import { truncateLabel } from '../../helpers';
import type { DiscoveryNode, DiscoveryVisibility } from '../../types';
import { getMaxChars } from '../geometry';
import { LEVELS, VISIBILITY_STYLES, type LabelPlacement } from '../levels';
import { getNodeColors } from './colors';

// SVG cannot express :hover / :focus-visible on shapes without a stylesheet hook.
const interactiveGroupCss = (hoverFill: string, focusStroke: string, canHover: boolean) =>
  css({
    outline: 'none',
    cursor: canHover ? 'pointer' : 'default',
    '&:hover [data-dg-shape]': canHover ? { fill: hoverFill } : {},
    '&:focus-visible [data-dg-shape]': {
      stroke: focusStroke,
      strokeWidth: 2,
    },
  });

const INSIDE_LABEL_Y: Record<DiscoveryVisibility, (cy: number, r: number) => number> = {
  visible: (cy) => cy,
  container: (cy, r) => cy - r + r * CONTAINER_TITLE_BAND_RATIO,
  dimmed: (cy) => cy,
  hidden: (cy) => cy,
};

const LABEL_ANCHOR: Record<
  LabelPlacement,
  {
    getY: (node: DiscoveryNode, visibility: DiscoveryVisibility) => number;
    dominantBaseline: 'middle' | 'hanging';
  }
> = {
  inside: {
    getY: (node, visibility) => INSIDE_LABEL_Y[visibility](node.cy, node.r),
    dominantBaseline: 'middle',
  },
  below: {
    getY: (node) => node.cy + node.r + node.r * LABEL_GAP_BELOW_RATIO,
    dominantBaseline: 'hanging',
  },
};

export interface DiscoveryCircleProps {
  node: DiscoveryNode;
  visibility: DiscoveryVisibility;
  onNodeClick: (node: DiscoveryNode, visibility: DiscoveryVisibility) => void;
}

export const DiscoveryCircle = memo(({ node, visibility, onNodeClick }: DiscoveryCircleProps) => {
  const { euiTheme } = useEuiTheme();
  const { cx, cy, r, label, level } = node;
  const levelConfig = LEVELS[level];
  const visibilityStyle = VISIBILITY_STYLES[visibility];
  const colors = getNodeColors(node, euiTheme, visibility);
  const interactive = visibilityStyle.isInteractive && levelConfig.isFocusable;
  const { fontRatio, widthRatio, placement } = levelConfig.label;
  const fontSize = r * fontRatio;
  const labelWidth = r * widthRatio;
  const { getY, dominantBaseline } = LABEL_ANCHOR[placement];
  const labelY = getY(node, visibility);
  const displayLabel = truncateLabel(label, getMaxChars(labelWidth, fontSize));
  // Outline width scales with circle radius so strokes stay readable at every zoom.
  const strokeWidth = r * STROKE_WORLD_RATIO;
  const strokeDash = r * STROKE_DASH_WORLD_RATIO;
  const showsCount = levelConfig.showsCount && node.count !== undefined;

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
        stroke={colors.border}
        strokeWidth={strokeWidth}
        strokeDasharray={`${strokeDash} ${strokeDash}`}
        opacity={visibilityStyle.opacity}
        pointerEvents={interactive ? 'visiblePainted' : 'none'}
      />
      {visibilityStyle.showsLabel ? (
        <text
          x={cx}
          y={labelY}
          textAnchor="middle"
          dominantBaseline={dominantBaseline}
          fill={euiTheme.colors.text}
          fontWeight={euiTheme.font.weight.medium}
          fontSize={fontSize}
          pointerEvents="none"
        >
          {displayLabel}
          {showsCount ? (
            <tspan x={cx} dy={`${COUNT_TSPAN_DY_EM}em`} fontSize={`${COUNT_FONT_SIZE_EM}em`}>
              {node.count}
            </tspan>
          ) : null}
        </text>
      ) : null}
    </>
  );

  if (!interactive) {
    return (
      <g data-test-subj={`contextDiscoveryNode-${level}`} pointerEvents="none">
        {shape}
      </g>
    );
  }

  const canHover = visibility === 'visible';

  return (
    <g
      role="button"
      tabIndex={canHover ? 0 : undefined}
      aria-label={label}
      data-test-subj={`contextDiscoveryNode-${level}`}
      css={interactiveGroupCss(colors.hoverFill, colors.border, canHover)}
      pointerEvents="visiblePainted"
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

DiscoveryCircle.displayName = 'DiscoveryCircle';
