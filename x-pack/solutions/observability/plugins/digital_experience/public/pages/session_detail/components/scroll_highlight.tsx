/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useSyncExternalStore } from 'react';
import { css } from '@emotion/react';
import { transparentize, useEuiTheme } from '@elastic/eui';
import type { SessionWaterfallLayout } from '../utils/session_timeline';
import type { VisibleRangeStore } from '../utils/visible_range';

/** As wide as this at least, where the visits on the screen are a pixel or two of a long session. */
const MIN_WIDTH_PX = 8;

/** How much the visits off the screen fade into the panel: a little, so their markers still read. */
const OFF_SCREEN_FADE = 0.3;

/**
 * Frames the part of the timeline the page is scrolled to, from the start of the first visit on the
 * screen to the end of the last, unless every visit is on it, and fades the rest a little, so the
 * visits on the screen keep their colors. It sits over the bar, the same height, and takes no
 * pointer events, so that a click or a hover still goes to the bar.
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
  const end = Math.max(last.offsetPercent + last.widthPercent, left);
  const fade = transparentize(euiTheme.colors.backgroundBasePlain, OFF_SCREEN_FADE);
  const layer = css({ position: 'absolute', top: 0, bottom: 0, pointerEvents: 'none' });
  return (
    <span
      aria-hidden={true}
      css={css({
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        borderRadius: euiTheme.border.radius.medium,
        pointerEvents: 'none',
      })}
    >
      <span css={[layer, css({ left: 0, background: fade })]} style={{ width: `${left}%` }} />
      <span css={[layer, css({ right: 0, background: fade })]} style={{ left: `${end}%` }} />
      <span
        data-test-subj="digitalExperienceTimelineScrollPosition"
        css={[
          layer,
          css({
            minWidth: MIN_WIDTH_PX,
            borderRadius: euiTheme.border.radius.small,
            // The bar is stripes of every colour, which no one colour reads over: a dark edge with
            // a light one inside it, all round, which hold over any of them.
            boxShadow: [
              `inset 0 0 0 2px ${euiTheme.colors.darkestShade}`,
              `inset 0 0 0 3px ${euiTheme.colors.emptyShade}`,
            ].join(', '),
          }),
        ]}
        style={{ left: `${left}%`, width: `${end - left}%` }}
      />
    </span>
  );
}
