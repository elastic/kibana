/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { euiFocusRing, mathWithUnits } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';

/**
 * Room around the line. The start gutter holds an icon marker at the very start, close to the line
 * and clear of the handle; the end gutter keeps the handle from being clipped.
 */
export const getBarGutters = ({
  euiTheme,
}: UseEuiTheme): { start: string; startIconOffset: string; end: string } => ({
  start: euiTheme.size.base,
  startIconOffset: mathWithUnits(euiTheme.size.base, (gutter) => gutter / -2),
  end: euiTheme.size.s,
});

/** How much the line and the handle grow, in pixels, while the bar is pointed at. */
const ACTIVE_GROWTH_PX = 2;

/** The stretch of the bar that maps to the recording; layers that must line up with it share it. */
const railBounds = (theme: UseEuiTheme) => {
  const gutters = getBarGutters(theme);
  return css`
    position: absolute;
    inset-block: 0;
    inset-inline: ${gutters.start} ${gutters.end};
  `;
};

/** A bar that grows from the start of the line. */
const barFromStart = css`
  position: absolute;
  inset: 0 auto 0 0;
`;

/** A larger invisible area around a small target, so it is easy to point at. */
export const hitArea = ({ euiTheme }: UseEuiTheme) => css`
  &::after {
    content: '';
    position: absolute;
    inset: -${euiTheme.size.xs};
  }
`;

export const timelineStyles = {
  wrapper: ({ euiTheme }: UseEuiTheme) => css`
    position: relative;
    height: ${euiTheme.size.l};
    &:hover [data-part='line'],
    &:focus-within [data-part='line'] {
      height: ${mathWithUnits(euiTheme.size.xs, (size) => size + ACTIVE_GROWTH_PX)};
    }
  `,
  slider: (theme: UseEuiTheme) => css`
    position: absolute;
    inset: 0;
    cursor: pointer;
    touch-action: none;
    ${euiFocusRing(theme, 'outset')};
    &:focus-visible {
      border-radius: ${theme.euiTheme.border.radius.control};
    }
  `,
  /** Every layer is aligned to this stretch of the bar. */
  rail: railBounds,
  layer: (theme: UseEuiTheme) => css`
    ${railBounds(theme)}
    pointer-events: none;
  `,
  line: ({ euiTheme }: UseEuiTheme) => css`
    position: absolute;
    inset-inline: 0;
    top: 50%;
    height: ${euiTheme.size.xs};
    transform: translateY(-50%);
    overflow: hidden;
    border-radius: ${euiTheme.size.xs};
    background: ${euiTheme.colors.backgroundBaseDisabled};
    pointer-events: none;
    transition: height ${euiTheme.animation.fast} ease-out;
  `,
  loaded: ({ euiTheme }: UseEuiTheme) => css`
    ${barFromStart}
    background: ${euiTheme.colors.borderBaseProminent};
  `,
  idle: ({ euiTheme }: UseEuiTheme) => css`
    position: absolute;
    inset-block: 0;
    background: ${euiTheme.colors.vis.euiColorVis8};
  `,
  progress: ({ euiTheme }: UseEuiTheme) => css`
    ${barFromStart}
    background: ${euiTheme.colors.primary};
  `,
  /** Solid at rest, hollow while the handle itself is hovered or held. */
  handle: (theme: UseEuiTheme) => {
    const { euiTheme } = theme;
    return css`
      position: absolute;
      top: 50%;
      box-sizing: border-box;
      width: ${euiTheme.size.m};
      height: ${euiTheme.size.m};
      transform: translate(-50%, -50%);
      border: ${euiTheme.border.width.thick} solid ${euiTheme.colors.primary};
      border-radius: 50%;
      background: ${euiTheme.colors.primary};
      pointer-events: auto;
      transition: width ${euiTheme.animation.fast} ease-out,
        height ${euiTheme.animation.fast} ease-out;
      ${hitArea(theme)}
      &:hover,
    &[data-dragging='true'] {
        width: ${mathWithUnits(euiTheme.size.m, (size) => size + ACTIVE_GROWTH_PX)};
        height: ${mathWithUnits(euiTheme.size.m, (size) => size + ACTIVE_GROWTH_PX)};
        background: ${euiTheme.colors.backgroundBasePlain};
      }
    `;
  },
};
