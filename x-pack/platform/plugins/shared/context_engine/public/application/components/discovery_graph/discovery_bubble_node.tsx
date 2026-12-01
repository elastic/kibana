/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiText,
  keys,
  transparentize,
  useEuiTheme,
  type EuiThemeComputed,
} from '@elastic/eui';
import { css, keyframes } from '@emotion/react';
import { type Node, type NodeProps, useStore } from '@xyflow/react';
import React, { memo, useMemo } from 'react';
import { CAMERA_DURATION_MS } from './discovery_constants';
import type { DiscoveryCircle, DiscoveryVisibility } from './discovery_types';

const OPACITY_TRANSITION_MS = 450;
const VISIBLE_FADE_DELAY_MS = Math.round(CAMERA_DURATION_MS * 0.6);
const MIN_ON_SCREEN_LABEL_PX = 9;
const KI_MOUNT_ANIMATION_MS = 420;
const BORDER_SCREEN_PX = 1.5;

const TARGET_LABEL_SCREEN_PX: Record<DiscoveryCircle['kind'], number> = {
  group: 22,
  type: 15,
  ki: 12,
};

const MAX_LABEL_RADIUS_RATIO: Record<DiscoveryCircle['kind'], number> = {
  group: 0.22,
  type: 0.22,
  ki: 0.3,
};

const kiMountIn = keyframes({
  from: { opacity: 0, transform: 'scale(0.92)' },
  to: { opacity: 1, transform: 'scale(1)' },
});

// React Flow requires node data to be a `Record<string, unknown>`.
export interface DiscoveryBubbleNodeData extends Record<string, unknown> {
  circle: DiscoveryCircle;
  visibility: DiscoveryVisibility;
  onCircleClick: (circle: DiscoveryCircle, visibility: DiscoveryVisibility) => void;
}

export type DiscoveryBubbleFlowNode = Node<DiscoveryBubbleNodeData, 'bubble'>;

const shellBaseCss = css({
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

const computeLabelFontPx = (
  kind: DiscoveryCircle['kind'],
  r: number,
  zoom: number
): number | undefined => {
  const targetScreenPx = TARGET_LABEL_SCREEN_PX[kind];
  const maxFontPx = r * MAX_LABEL_RADIUS_RATIO[kind];
  let fontPx = targetScreenPx / zoom;
  if (fontPx > maxFontPx) {
    fontPx = maxFontPx;
  }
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
  const { circle, visibility, onCircleClick } = data;
  const { fill, hoverFill, border } = getKindColors(circle.kind, euiTheme, visibility);
  const borderWidth = Math.max(1, BORDER_SCREEN_PX / zoom);

  const fontPx = useMemo(
    () => computeLabelFontPx(circle.kind, circle.r, zoom),
    [circle.kind, circle.r, zoom]
  );

  const showLabel = visibility !== 'hidden' && fontPx !== undefined;
  const isContainer = visibility === 'container';
  const fadeDelayMs = visibility === 'visible' ? VISIBLE_FADE_DELAY_MS : 0;
  const bubbleOpacity = visibilityOpacity(visibility);
  const interactive = canInteract(visibility);

  const bubbleCss = css(
    shellBaseCss,
    css({
      alignItems: isContainer ? 'flex-start' : 'center',
      justifyContent: isContainer ? 'flex-start' : 'center',
      backgroundColor: fill,
      border: `${borderWidth}px dotted ${border}`,
      opacity: bubbleOpacity,
      transition: `opacity ${OPACITY_TRANSITION_MS}ms ease`,
      transitionDelay: `${fadeDelayMs}ms`,
      pointerEvents: interactive ? 'auto' : 'none',
      cursor: visibility === 'visible' ? 'pointer' : 'default',
      '&:hover': visibility === 'visible' ? { backgroundColor: hoverFill } : {},
      ...(circle.kind === 'ki'
        ? { animation: `${kiMountIn} ${KI_MOUNT_ANIMATION_MS}ms ease` }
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
      ? Math.max(10, fontPx * 0.75)
      : undefined;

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
      {showLabel ? (
        <div css={innerCss}>
          <EuiText css={css({ maxWidth: '100%', lineHeight: 1.2 })}>
            <span
              css={css({
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                color: euiTheme.colors.text,
                fontWeight: euiTheme.font.weight.medium,
              })}
              style={{ fontSize: fontPx }}
            >
              {circle.label}
            </span>
          </EuiText>
          {countFontPx !== undefined ? (
            <EuiBadge color="hollow">
              <span style={{ fontSize: countFontPx }}>{circle.count}</span>
            </EuiBadge>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

DiscoveryBubbleNode.displayName = 'DiscoveryBubbleNode';