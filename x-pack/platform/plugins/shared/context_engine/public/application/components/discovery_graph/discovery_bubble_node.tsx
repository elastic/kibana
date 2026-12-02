/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiText, keys, transparentize, useEuiTheme, type EuiThemeComputed } from '@elastic/eui';
import { css, keyframes } from '@emotion/react';
import { type Node, type NodeProps, useStore } from '@xyflow/react';
import React, { memo, useMemo } from 'react';
import { CAMERA_DURATION_MS } from './discovery_constants';
import type { DiscoveryCircle, DiscoveryVisibility } from './discovery_types';

const OPACITY_TRANSITION_MS = 450;
const VISIBLE_FADE_DELAY_MS = Math.round(CAMERA_DURATION_MS * 0.6);
const MIN_ON_SCREEN_LABEL_PX = 9;
const KI_MIN_ON_SCREEN_LABEL_PX = 7;
const MIN_ON_SCREEN_PREVIEW_DOTS_PX = 24;
const PREVIEW_DOTS_OPACITY_TRANSITION_MS = 300;
// The count is sized relative to the title so it scales with zoom like the title.
const COUNT_FONT_RATIO = 0.75;
const BORDER_SCREEN_PX = 1.5;

const TARGET_LABEL_SCREEN_PX: Record<Exclude<DiscoveryCircle['kind'], 'ki'>, number> = {
  group: 22,
  type: 15,
};

const MAX_LABEL_RADIUS_RATIO: Record<Exclude<DiscoveryCircle['kind'], 'ki'>, number> = {
  group: 0.22,
  type: 0.22,
};

// KI nodes are rounded rectangles inscribed in their packed circle (width² + height² = (2r)²).
// Label fonts are fixed in world units, so line breaks never change with zoom.
const KI_RECT_WIDTH_RATIO = 1.8;
const KI_RECT_HEIGHT_RATIO = 0.87;
const KI_CORNER_RADIUS_RATIO = 0.22;
const KI_MAX_FONT_RADIUS_RATIO = 0.3;
const KI_MIN_FONT_RADIUS_RATIO = 0.17;
const KI_LABEL_MAX_LINES = 2;
const KI_LABEL_PADDING_RATIO = 0.1;
const KI_AVG_CHAR_WIDTH_EM = 0.55;
const KI_WORD_WRAP_SLACK = 1.15;

const LOADING_SPIN_MS = 4000;
const LOADING_BORDER_SCREEN_PX = 3;

const spin = keyframes({
  from: { transform: 'rotate(0deg)' },
  to: { transform: 'rotate(360deg)' },
});

// React Flow requires node data to be a `Record<string, unknown>`.
export interface DiscoveryBubbleNodeData extends Record<string, unknown> {
  circle: DiscoveryCircle;
  visibility: DiscoveryVisibility;
  /** The circle's content is loading: its border spins. */
  isLoading: boolean;
  onCircleClick: (circle: DiscoveryCircle, visibility: DiscoveryVisibility) => void;
}

export type DiscoveryBubbleFlowNode = Node<DiscoveryBubbleNodeData, 'bubble'>;

const shellBaseCss = css({
  position: 'relative',
  width: '100%',
  height: '100%',
  boxSizing: 'border-box',
  borderRadius: '50%',
  display: 'flex',
  overflow: 'hidden',
  textAlign: 'center',
});

const innerCenteredCss = css({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 4,
  padding: '0 6px',
  maxWidth: '100%',
  width: '100%',
  pointerEvents: 'none',
});

interface KindColors {
  fill: string;
  hoverFill: string;
  border: string;
}

const getKindColors = (
  kind: DiscoveryCircle['kind'],
  euiTheme: EuiThemeComputed,
  visibility: DiscoveryVisibility
): KindColors => {
  const base = ((): { color: string; fillAlpha: number } => {
    switch (kind) {
      case 'group':
        return { color: euiTheme.colors.primary, fillAlpha: 0.1 };
      case 'type':
        return { color: euiTheme.colors.darkShade, fillAlpha: 0.1 };
      case 'ki':
        return { color: euiTheme.colors.success, fillAlpha: 0.16 };
    }
  })();

  if (visibility === 'container') {
    return {
      fill: transparentize(base.color, 0.02),
      hoverFill: transparentize(base.color, 0.04),
      border: transparentize(base.color, 0.5),
    };
  }

  return {
    fill: transparentize(base.color, base.fillAlpha),
    hoverFill: transparentize(base.color, base.fillAlpha + 0.1),
    border: transparentize(base.color, 0.8),
  };
};

/** Preview dots hint at the *child* kind: types inside groups, KIs inside types. */
const getPreviewDotColors = (
  circleKind: 'group' | 'type',
  euiTheme: EuiThemeComputed
): { fill: string; stroke: string } => {
  const color = circleKind === 'group' ? euiTheme.colors.darkShade : euiTheme.colors.success;
  return {
    fill: transparentize(color, 0.14),
    stroke: transparentize(color, 0.5),
  };
};

const visibilityOpacity = (visibility: DiscoveryVisibility): number => {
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

/** Largest font (world px) that fits the label in the KI rectangle within the line limit. */
const computeKiFontPx = (r: number, label: string): number => {
  const textWidth = r * (KI_RECT_WIDTH_RATIO - 2 * KI_LABEL_PADDING_RATIO);
  const charsPerLine = Math.max(
    1,
    Math.ceil(label.length / KI_LABEL_MAX_LINES) * KI_WORD_WRAP_SLACK
  );
  const fontByWidth = textWidth / (KI_AVG_CHAR_WIDTH_EM * charsPerLine);
  // Long labels stop shrinking at the floor and are cut with an ellipsis instead of vanishing.
  return Math.min(
    r * KI_MAX_FONT_RADIUS_RATIO,
    Math.max(r * KI_MIN_FONT_RADIUS_RATIO, fontByWidth)
  );
};

const computeLabelFontPx = (
  circle: Pick<DiscoveryCircle, 'kind' | 'r' | 'label'>,
  zoom: number
): number | undefined => {
  const { kind, r, label } = circle;
  if (kind === 'ki') {
    const kiFontPx = computeKiFontPx(r, label);
    return kiFontPx * zoom < KI_MIN_ON_SCREEN_LABEL_PX ? undefined : kiFontPx;
  }
  const maxFontPx = r * MAX_LABEL_RADIUS_RATIO[kind];
  const fontPx = Math.min(TARGET_LABEL_SCREEN_PX[kind] / zoom, maxFontPx);
  if (fontPx * zoom < MIN_ON_SCREEN_LABEL_PX) {
    return undefined;
  }
  return fontPx;
};

const quantizeZoom = (zoom: number): number => Math.round(zoom * 40) / 40;

const canInteract = (visibility: DiscoveryVisibility): boolean =>
  visibility === 'visible' || visibility === 'container';

export const DiscoveryBubbleNode = memo(({ data }: NodeProps<DiscoveryBubbleFlowNode>) => {
  const { euiTheme } = useEuiTheme();
  const zoom = useStore((state) => quantizeZoom(state.transform[2]));
  const { circle, visibility, isLoading, onCircleClick } = data;
  const { fill, hoverFill, border } = getKindColors(circle.kind, euiTheme, visibility);
  const borderWidth = Math.max(1, BORDER_SCREEN_PX / zoom);

  const fontPx = useMemo(
    () => computeLabelFontPx({ kind: circle.kind, r: circle.r, label: circle.label }, zoom),
    [circle.kind, circle.r, circle.label, zoom]
  );

  const showLabel = visibility !== 'hidden' && fontPx !== undefined;
  const isContainer = visibility === 'container';
  const isKi = circle.kind === 'ki';
  const fadeDelayMs = visibility === 'visible' ? VISIBLE_FADE_DELAY_MS : 0;
  const bubbleOpacity = visibilityOpacity(visibility);
  const interactive = canInteract(visibility);

  const bubbleCss = css(
    shellBaseCss,
    css({
      alignItems: isContainer ? 'flex-start' : 'center',
      justifyContent: isContainer ? 'flex-start' : 'center',
      backgroundColor: fill,
      border: isKi ? 'none' : `${borderWidth}px dotted ${border}`,
      opacity: bubbleOpacity,
      transition: `opacity ${OPACITY_TRANSITION_MS}ms ease`,
      transitionDelay: `${fadeDelayMs}ms`,
      pointerEvents: interactive ? 'auto' : 'none',
      cursor: visibility === 'visible' ? 'pointer' : 'default',
      '&:hover': visibility === 'visible' ? { backgroundColor: hoverFill } : {},
      ...(isKi
        ? {
            width: `${(KI_RECT_WIDTH_RATIO / 2) * 100}%`,
            height: `${(KI_RECT_HEIGHT_RATIO / 2) * 100}%`,
            // Percent margins resolve against the width, which centres the rectangle vertically.
            margin: `${((2 - KI_RECT_HEIGHT_RATIO) / 4) * 100}% ${
              ((2 - KI_RECT_WIDTH_RATIO) / 4) * 100
            }%`,
            borderRadius: `${circle.r * KI_CORNER_RADIUS_RATIO}px`,
          }
        : {}),
    })
  );

  const innerCss = useMemo(
    () =>
      isContainer
        ? css(innerCenteredCss, {
            justifyContent: 'flex-start',
            paddingTop: `${circle.r * 0.16}px`,
          })
        : innerCenteredCss,
    [circle.r, isContainer]
  );

  const countFontPx =
    fontPx !== undefined && circle.count !== undefined && circle.kind !== 'ki'
      ? fontPx * COUNT_FONT_RATIO
      : undefined;

  const previewDots = circle.previewDots;
  const showPreviewDotLayer =
    previewDots !== undefined &&
    previewDots.length > 0 &&
    circle.kind !== 'ki' &&
    circle.r * zoom >= MIN_ON_SCREEN_PREVIEW_DOTS_PX;
  const previewDotColors =
    circle.kind === 'group' || circle.kind === 'type'
      ? getPreviewDotColors(circle.kind, euiTheme)
      : undefined;
  const previewDotsOpacity = visibility === 'visible' ? 1 : 0;

  const activate = (): void => {
    if (!interactive) {
      return;
    }
    onCircleClick(circle, visibility);
  };

  return (
    <div
      css={bubbleCss}
      role={interactive ? 'button' : undefined}
      tabIndex={visibility === 'visible' ? 0 : undefined}
      aria-label={circle.label}
      title={isKi ? circle.label : undefined}
      onClick={(event) => {
        event.stopPropagation();
        activate();
      }}
      onKeyDown={(event) => {
        if (!interactive) {
          return;
        }
        if (event.key === keys.ENTER || event.key === keys.SPACE) {
          event.preventDefault();
          event.stopPropagation();
          activate();
        }
      }}
      data-test-subj="contextDiscoveryBubbleNode"
    >
      {isLoading ? (
        <div
          css={css({
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            border: `${Math.max(1, LOADING_BORDER_SCREEN_PX / zoom)}px dotted ${
              euiTheme.colors.primary
            }`,
            animation: `${spin} ${LOADING_SPIN_MS}ms linear infinite`,
            pointerEvents: 'none',
          })}
          data-test-subj="contextDiscoveryBubbleLoading"
        />
      ) : null}
      {showPreviewDotLayer && previewDotColors !== undefined ? (
        <svg
          css={css({
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            opacity: previewDotsOpacity,
            transition: `opacity ${PREVIEW_DOTS_OPACITY_TRANSITION_MS}ms ease`,
          })}
          viewBox={`${-circle.r} ${-circle.r} ${circle.r * 2} ${circle.r * 2}`}
          aria-hidden
        >
          {previewDots.map((dot, index) =>
            circle.kind === 'type' ? (
              <rect
                key={index}
                x={dot.x - (dot.r * KI_RECT_WIDTH_RATIO) / 2}
                y={dot.y - (dot.r * KI_RECT_HEIGHT_RATIO) / 2}
                width={dot.r * KI_RECT_WIDTH_RATIO}
                height={dot.r * KI_RECT_HEIGHT_RATIO}
                rx={dot.r * KI_CORNER_RADIUS_RATIO}
                fill={previewDotColors.fill}
              />
            ) : (
              <circle
                key={index}
                cx={dot.x}
                cy={dot.y}
                r={dot.r}
                fill={previewDotColors.fill}
                stroke={previewDotColors.stroke}
                strokeWidth={1 / zoom}
              />
            )
          )}
        </svg>
      ) : null}
      {showLabel ? (
        <div
          css={css(innerCss, { position: 'relative' })}
          style={isKi ? { padding: `0 ${circle.r * KI_LABEL_PADDING_RATIO}px` } : undefined}
        >
          <EuiText css={css({ maxWidth: '100%', lineHeight: 1.2 })}>
            <span
              css={css(
                {
                  display: 'block',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  color: euiTheme.colors.text,
                  fontWeight: euiTheme.font.weight.medium,
                },
                isKi && {
                  display: '-webkit-box',
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: KI_LABEL_MAX_LINES,
                  overflowWrap: 'anywhere',
                }
              )}
              style={{ fontSize: fontPx }}
            >
              {circle.label}
            </span>
          </EuiText>
          {countFontPx !== undefined ? (
            <span
              css={css({
                padding: '0 0.5em',
                borderRadius: '1em',
                border: `0.08em solid ${euiTheme.border.color}`,
                color: euiTheme.colors.text,
                lineHeight: 1.4,
              })}
              style={{ fontSize: countFontPx }}
            >
              {circle.count}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

DiscoveryBubbleNode.displayName = 'DiscoveryBubbleNode';
