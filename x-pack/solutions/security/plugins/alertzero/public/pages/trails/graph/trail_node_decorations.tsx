/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { euiCanAnimate, useEuiTheme } from '@elastic/eui';
import type { EuiThemeComputed } from '@elastic/eui';
import { createPulseKeyframes } from '../trail_shared';
import {
  NODE_BORDER_RADIUS,
  NODE_HEADER_HEIGHT,
  NODE_WIDTH,
  STACKED_GHOST_OFFSET,
  STACKED_GHOST_SCALE,
} from './trail_node_layout';

/** The ring pulses down to 0.3; the connector pill, a smaller target, only to 0.4. */
const pulse = createPulseKeyframes(0.3);

/**
 * A ring around the card, as the origin ring of the entity graph: an absolutely positioned,
 * non-interactive border `inset` outside the card.
 */
const getRingCss = (euiTheme: EuiThemeComputed, color: string, inset: string) => css`
  position: absolute;
  inset: -${inset};
  border-radius: calc(${NODE_BORDER_RADIUS}px + ${inset});
  border: ${euiTheme.border.width.thin} solid ${color};
  pointer-events: none;
`;

/** The pending ring pulses where animation is allowed and is a static ring under reduced motion. */
const getPendingRingCss = (euiTheme: EuiThemeComputed, inset: string) => css`
  ${getRingCss(euiTheme, euiTheme.colors.warning, inset)}

  ${euiCanAnimate} {
    animation: ${pulse} 1.2s ease-in-out infinite;
  }
`;

interface TrailNodeRingsProps {
  isOrigin: boolean;
  isPending: boolean;
}

/**
 * The rings around a card, siblings of the card so its hidden overflow does not clip them. The
 * origin ring (primary) is the entity graph's; the pending ring (warning) pulses. A node that is
 * both keeps both visible: the pending ring sits one step further out.
 */
export const TrailNodeRings: React.FC<TrailNodeRingsProps> = ({ isOrigin, isPending }) => {
  const { euiTheme } = useEuiTheme();
  const pendingInset = isOrigin ? euiTheme.size.base : euiTheme.size.s;

  return (
    <>
      {isOrigin ? (
        <div
          aria-hidden="true"
          data-test-subj="trailNode-origin-ring"
          css={getRingCss(euiTheme, euiTheme.colors.primary, euiTheme.size.s)}
        />
      ) : null}
      {isPending ? (
        <div
          aria-hidden="true"
          data-test-subj="trailNode-pending-ring"
          css={getPendingRingCss(euiTheme, pendingInset)}
        />
      ) : null}
    </>
  );
};

/**
 * The ghost of a second card peeking out below a card that stands for a group, as in the entity
 * graph. It has no z-index: the frame renders it before the card, so the card paints over it.
 */
export const TrailStackedGhost: React.FC = () => {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      aria-hidden="true"
      data-test-subj="trailNodeStackedGhost"
      css={css`
        position: absolute;
        width: ${NODE_WIDTH}px;
        height: ${NODE_HEADER_HEIGHT}px;
        left: 0;
        bottom: -${STACKED_GHOST_OFFSET}px;
        background-color: ${euiTheme.colors.backgroundBasePlain};
        border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
        border-radius: ${NODE_BORDER_RADIUS}px;
        transform: scale(${STACKED_GHOST_SCALE});
        transform-origin: center bottom;
      `}
    />
  );
};
