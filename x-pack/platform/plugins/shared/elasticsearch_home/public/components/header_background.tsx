/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import { useEuiTheme } from '@elastic/eui';
import backgroundImage from './assets/header_background.svg';

// The original artwork drew these dots at 50% opacity.
const HEADER_BACKGROUND_OPACITY = 0.5;

// Asset size. The dots are a mask, so the element has to supply its own box.
const HEADER_BACKGROUND_WIDTH = 964;
const HEADER_BACKGROUND_HEIGHT = 552;

// Single-color dot field. The SVG is a mask painted with `backgrounds.filled.text`
// (`colors.backgroundFilledText`) so the same asset follows light and dark mode.
export const headerBackground = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  z-index: 0;
  top: 40px;
  right: -140px;
  width: ${HEADER_BACKGROUND_WIDTH}px;
  height: ${HEADER_BACKGROUND_HEIGHT}px;
  pointer-events: none;
  background-color: ${euiTheme.colors.backgroundFilledText};
  opacity: ${HEADER_BACKGROUND_OPACITY};
  mask-image: url(${backgroundImage});
  mask-repeat: no-repeat;
  mask-size: 100% 100%;
  -webkit-mask-image: url(${backgroundImage});
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-size: 100% 100%;
`;

/** Dot field behind the integrated home header. */
export const HeaderBackground = () => {
  const theme = useEuiTheme();

  return (
    <div
      aria-hidden
      css={headerBackground(theme)}
      data-test-subj="elasticsearchHomeHeaderBackground"
    />
  );
};
