/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

import backgroundImage from './assets/header_background.svg';

// Mask size. The dots are a painted layer, so the element supplies its own box.
// The field is the previous silhouette scaled onto an 8px grid (from 10px).
const HEADER_BACKGROUND_WIDTH = 776;
const HEADER_BACKGROUND_HEIGHT = 448;

// Containing block for the dot field, so it tracks the header card.
export const headerContainer = css`
  position: relative;
`;

// Positioned so it paints above the dot field, which comes earlier in the DOM.
export const headerCard = css`
  position: relative;
`;

// Hangs past the restricted column. Painted with `borderBaseProminent` so one mask follows color mode.
// Sits just under the content layer so it stays behind the copy below the card.
export const headerDotField = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  z-index: calc(${euiTheme.levels.content} - 1);
  top: -32px;
  right: -98px;
  width: ${HEADER_BACKGROUND_WIDTH}px;
  height: ${HEADER_BACKGROUND_HEIGHT}px;
  pointer-events: none;
  background-color: ${euiTheme.colors.borderBaseProminent};
  mask-image: url(${backgroundImage});
  mask-repeat: no-repeat;
  mask-size: 100% 100%;
`;

// Right side of the header panel on wide cards, and centered above the copy on narrow ones.
export const headerIllustration = ({ euiTheme }: UseEuiTheme, isSideBySide: boolean) => css`
  align-self: center;
  width: 340px;
  max-width: 100%;
  flex-shrink: 0;
  padding-block: ${euiTheme.size.l} ${isSideBySide ? euiTheme.size.l : 0};
  padding-inline: ${isSideBySide ? 0 : euiTheme.size.l} ${euiTheme.size.l};
`;

export const agentIllustration = css`
  display: block;
  width: 100%;
  height: auto;
`;
