/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

import backgroundImage from '../assets/header_background.svg';

// Matches the size of header_background.svg, which masks the dot field.
const HEADER_BACKGROUND_WIDTH = 776;
const HEADER_BACKGROUND_HEIGHT = 448;

// Containing block for the dot field, so it tracks the header card.
export const headerContainer = css`
  position: relative;
`;

// Hangs past the restricted column. Painted with `borderBaseProminent` so one mask follows color mode.
// Sits just under the content layer so it stays behind the card and the copy below it.
export const headerDotField = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  z-index: calc(${euiTheme.levels.content} - 1);
  top: -48px;
  right: -98px;
  width: ${HEADER_BACKGROUND_WIDTH}px;
  height: ${HEADER_BACKGROUND_HEIGHT}px;
  background-color: ${euiTheme.colors.borderBaseProminent};
  mask-image: url(${backgroundImage});
`;

// Right side of the header panel on wide cards, and centered above the copy on narrow ones.
export const headerIllustration = ({ euiTheme }: UseEuiTheme, isHorizontalLayout: boolean) => css`
  align-self: center;
  width: 340px;
  max-width: 100%;
  padding-block: ${euiTheme.size.l} ${isHorizontalLayout ? euiTheme.size.l : 0};
  padding-inline: ${isHorizontalLayout ? 0 : euiTheme.size.l} ${euiTheme.size.l};
`;

export const agentIllustration = css`
  display: block;
  width: 100%;
  height: auto;
`;
