/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import { EuiToolTip } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import type { WaterfallMarker } from '../utils/session_timeline';
import { JUMP_HINT, anchorStyle } from './waterfall_shared';

const MARKER_HIT_WIDTH = 8;

const markerStyle =
  (color: 'danger' | 'warning') =>
  ({ euiTheme }: UseEuiTheme) =>
    css({
      width: '100%',
      height: '100%',
      display: 'flex',
      justifyContent: 'center',
      '&::after': {
        content: '""',
        width: 2,
        background: euiTheme.colors[color],
        boxShadow: `0 0 0 1px ${euiTheme.colors.emptyShade}`,
      },
    });

const componentStyles = {
  // A hit area wider than the 2px line, so the marker can be hovered for its tooltip.
  errorMarker: markerStyle('danger'),
  frustrationMarker: markerStyle('warning'),
};

/** A marker's tooltip: what it is, and that a click on it goes to its visit. */
const withJumpHint = (label: string): ReactNode => (
  <>
    {label}
    <br />
    {JUMP_HINT}
  </>
);

/** A marker per event on the bar, each with a tooltip of its label. */
export function Markers({
  markers,
  labelOf,
  variant,
  isDimmed,
  onSelect,
  'data-test-subj': dataTestSubj,
}: {
  markers: WaterfallMarker[];
  labelOf: (event: WaterfallMarker['event']) => string;
  variant: 'errorMarker' | 'frustrationMarker';
  /** Marks the ones a search leaves out, which are drawn faint. */
  isDimmed?: (marker: WaterfallMarker) => boolean;
  /** Goes to the visit the marker is in, by its own position, not the pointer's. */
  onSelect: (marker: WaterfallMarker) => void;
  'data-test-subj': string;
}) {
  const styles = useMemoCss(componentStyles);
  return (
    <>
      {markers.map((marker, index) => {
        const { offsetPercent, event } = marker;
        const label = labelOf(event);
        return (
          <EuiToolTip
            key={index}
            content={withJumpHint(label)}
            anchorProps={{
              style: anchorStyle({
                // Shifted back by the same share of its width, so it stays inside the bar,
                // which clips: centered mid-bar, flush with the end for a marker at 100%, as
                // errors often end a session.
                left: `${offsetPercent}%`,
                transform: `translateX(-${offsetPercent}%)`,
                width: MARKER_HIT_WIDTH,
                ...(isDimmed?.(marker) ? { opacity: 0.15 } : {}),
              }),
            }}
          >
            <span
              data-test-subj={dataTestSubj}
              data-waterfall-marker="true"
              // Out of the tab order, which the visit segments take one stop of: a long session has
              // hundreds of markers. A click still goes to the visit, which the keyboard reaches
              // by the segments, the issue stepper and the cards.
              tabIndex={-1}
              role="button"
              aria-label={label}
              css={styles[variant]}
              onClick={(clickEvent) => {
                // The marker's hit area spans several visits on a dense bar: not the bar's click.
                clickEvent.stopPropagation();
                onSelect(marker);
              }}
              onKeyDown={(keyEvent) => {
                if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
                  keyEvent.preventDefault();
                  onSelect(marker);
                }
              }}
            />
          </EuiToolTip>
        );
      })}
    </>
  );
}
