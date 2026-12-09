/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

/** Styles shared by the player stage and the thumbnail, which both scale a recorded viewport. */
export const stageStyles = {
  /** The clipped box the scaled viewport is drawn in. */
  frame: ({ euiTheme }: UseEuiTheme) => css`
    position: relative;
    overflow: hidden;
    background-color: ${euiTheme.colors.backgroundBaseSubdued};
  `,
  /** The frame takes the space left over in a flex column. */
  fill: css`
    flex: 1 1 auto;
    min-height: 0;
  `,
  /** The frame has a fixed size and an outline. */
  outlined: ({ euiTheme }: UseEuiTheme) => css`
    flex: none;
    border: ${euiTheme.border.thin};
    border-radius: ${euiTheme.border.radius.control};
  `,
  /** The viewport element, positioned and scaled from the frame's top left corner. */
  viewport: css`
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: 0 0;
  `,
  /** A transparent layer over the viewport that receives the viewer's clicks. */
  clickLayer: css`
    position: absolute;
    inset: 0;
    cursor: pointer;
  `,
};
