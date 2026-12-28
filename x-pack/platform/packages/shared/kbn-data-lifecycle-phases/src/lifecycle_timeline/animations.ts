/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { css, keyframes } from '@emotion/react';
import { euiCanAnimate, type EuiThemeComputed } from '@elastic/eui';

const fadeIn = keyframes`
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
`;

// `ease-in-out`, not a front-loaded curve: a fast start would look almost done by the first paint
// when the main thread is briefly busy, and read as a jump.
const getGridColumnsTransitionCss = (euiTheme: EuiThemeComputed) =>
  css`
    ${euiCanAnimate} {
      transition: grid-template-columns ${euiTheme.animation.normal} ease-in-out;
    }
  `;

/** Counts the top-level tracks: `minmax(96px, 1fr)` is one and `repeat(3, 1fr)` is three. */
export const countTracks = (gridTemplateColumns: string): number => {
  const tokens: string[] = [];
  let depth = 0;
  let token = '';
  for (const char of gridTemplateColumns) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (/\s/.test(char) && depth === 0) {
      if (token) tokens.push(token);
      token = '';
    } else {
      token += char;
    }
  }
  if (token) tokens.push(token);

  return tokens.reduce((count, current) => {
    const repeat = /^repeat\(\s*(\d+)\s*,(.*)\)$/s.exec(current);
    return count + (repeat ? Number(repeat[1]) * countTracks(repeat[2]) : 1);
  }, 0);
};

/**
 * Animates the widths when the periods change. Returns nothing when `enabled` is false, for changes
 * that should snap, or when the number of tracks changed, since CSS can't interpolate that and the
 * layout would smear.
 */
export const useGridColumnsTransitionCss = (
  euiTheme: EuiThemeComputed,
  gridTemplateColumns: string,
  enabled: boolean = true
) => {
  const trackCount = countTracks(gridTemplateColumns);
  const prevTrackCountRef = useRef(trackCount);
  const sameTrackCount = prevTrackCountRef.current === trackCount;
  useEffect(() => {
    prevTrackCountRef.current = trackCount;
  }, [trackCount]);
  return enabled && sameTrackCount ? getGridColumnsTransitionCss(euiTheme) : undefined;
};

/** Fades a period in as it appears, so new ones don't pop into place. */
export const getPeriodFadeInCss = (euiTheme: EuiThemeComputed) =>
  css`
    ${euiCanAnimate} {
      animation: ${fadeIn} ${euiTheme.animation.fast} ${euiTheme.animation.resistance};
    }
  `;
