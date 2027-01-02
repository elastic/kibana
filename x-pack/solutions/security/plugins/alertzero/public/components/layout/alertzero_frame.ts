/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { css, type SerializedStyles } from '@emotion/react';
import { useEuiShadow, useEuiTheme } from '@elastic/eui';
import { ALERTZERO_APPLICATION_HEIGHT } from './constants';

/** Space between the nav card and the page card, and the page card's inner padding. */
const CARD_GAP_PX = 8;
const CONTENT_PADDING_PX = 12;

export interface AlertZeroFrameCss {
  /** The backdrop behind the two cards. */
  outer: SerializedStyles;
  /** The page card: the header and everything under it. */
  main: SerializedStyles;
  /** The page card's body under the header. */
  content: SerializedStyles;
  /** The template's minimum height: the application area, not the viewport. */
  minHeight: string;
}

export interface AlertZeroFrameOptions {
  /**
   * A push flyout is open beside the page card. The card then drops its right border and corners,
   * so the card and the flyout read as one card split by the flyout's own border.
   */
  joinsFlyout?: boolean;
}

/**
 * The AlertZero page frame: the side nav and the page are two white cards on the page backdrop,
 * 8px apart, each with its own top. The nav card styles itself; this styles the rest.
 */
export const useAlertZeroFrameCss = ({
  joinsFlyout = false,
}: AlertZeroFrameOptions = {}): AlertZeroFrameCss => {
  const { euiTheme } = useEuiTheme();
  const shadow = useEuiShadow('xs');

  return useMemo(
    () => ({
      outer: css`
        background: ${euiTheme.colors.body};
        gap: ${CARD_GAP_PX}px;
      `,
      // Exactly the application area's height, so both cards end where the frame does.
      minHeight: ALERTZERO_APPLICATION_HEIGHT,
      main: css`
        min-width: 0;
        /* Keeps the header's square corners inside the card's rounded ones. Clip, unlike hidden,
           makes no scroll container, so the sticky header still sticks. */
        overflow: clip;
        background: ${euiTheme.colors.backgroundBasePlain};
        border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued};
        border-radius: ${euiTheme.size.base};
        ${shadow};
        ${
          joinsFlyout &&
          css`
            border-inline-end: none;
            border-start-end-radius: 0;
            border-end-end-radius: 0;
          `
        }
      `,
      content: css`
        padding: ${CONTENT_PADDING_PX}px;
      `,
    }),
    [euiTheme, shadow, joinsFlyout]
  );
};
