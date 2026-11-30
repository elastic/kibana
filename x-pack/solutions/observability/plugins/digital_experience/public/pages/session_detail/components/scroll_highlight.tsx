/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useSyncExternalStore } from 'react';
import { css } from '@emotion/react';
import { useEuiTheme } from '@elastic/eui';
import type { SessionWaterfallLayout } from '../utils/session_timeline';
import type { VisibleRangeStore } from '../utils/visible_range';

/** As wide as this at least, where the visits on the screen are a pixel or two of a long session. */
const MIN_WIDTH_PX = 8;

/** How far it reaches above and below the bar, so that it frames the bar and does not sit in it. */
export const HIGHLIGHT_REACH_PX = 6;

/**
 * Highlights the part of the timeline the page is scrolled to: from the start of the first visit
 * on the screen to the end of the last, unless every visit is on it. It is drawn over the bar and reaches past its top and
 * bottom, like a frame, so it is a child of what holds the bar, not of the bar, which clips. It
 * takes no pointer events, so that a click or a hover still goes to the bar.
 */
export function ScrollHighlight({
  store,
  layout,
}: {
  store: VisibleRangeStore;
  layout: SessionWaterfallLayout;
}) {
  const { euiTheme } = useEuiTheme();
  const range = useSyncExternalStore(store.subscribe, store.get);
  const first = range && layout.segments[range.first];
  const last = range && layout.segments[range.last];
  // The whole session on the screen is nothing to point at.
  if (!first || !last || (range.first === 0 && range.last === layout.segments.length - 1)) {
    return null;
  }
  const left = first.offsetPercent;
  const width = Math.max(last.offsetPercent + last.widthPercent - left, 0);
  return (
    <span
      aria-hidden={true}
      data-test-subj="digitalExperienceTimelineScrollPosition"
      css={css({
        position: 'absolute',
        top: -HIGHLIGHT_REACH_PX,
        bottom: -HIGHLIGHT_REACH_PX,
        minWidth: MIN_WIDTH_PX,
        pointerEvents: 'none',
        // The bar is stripes of every colour, which no one colour reads over: a dark edge with a
        // light one inside it, all round, and a light tint, which hold over any of them.
        background: `${euiTheme.colors.emptyShade}73`,
        boxShadow: [
          `inset 0 0 0 2px ${euiTheme.colors.darkestShade}`,
          `inset 0 0 0 3px ${euiTheme.colors.emptyShade}`,
        ].join(', '),
      })}
      style={{ left: `${left}%`, width: `${width}%` }}
    />
  );
}
