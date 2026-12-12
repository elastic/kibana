/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css, keyframes } from '@emotion/react';
import { euiCanAnimate, type UseEuiTheme } from '@elastic/eui';

const slideKeyframes = {
  inFromRight: keyframes`
    0% { transform: translateX(100%); }
    100% { transform: translateX(0); }
  `,
  outToLeft: keyframes`
    0% { transform: translateX(0); }
    100% { transform: translateX(-100%); }
  `,
  inFromLeft: keyframes`
    0% { transform: translateX(-100%); }
    100% { transform: translateX(0); }
  `,
  outToRight: keyframes`
    0% { transform: translateX(0); }
    100% { transform: translateX(100%); }
  `,
};

export const createContextMenuStyles = ({ euiTheme }: Pick<UseEuiTheme, 'euiTheme'>) => {
  const slideBase = css`
    animation-fill-mode: forwards;
    animation-duration: ${euiTheme.animation.normal};
    animation-timing-function: ${euiTheme.animation.resistance};
  `;

  return {
    container: css`
      position: relative;
      overflow: hidden;
      inline-size: 100%;
    `,
    incoming: (direction: 'next' | 'previous') => css`
      position: relative;

      ${euiCanAnimate} {
        ${slideBase}
        animation-name: ${
          direction === 'next' ? slideKeyframes.inFromRight : slideKeyframes.inFromLeft
        };
      }
    `,
    outgoing: (direction: 'next' | 'previous') => css`
      position: absolute;
      inset-block-start: 0;
      inset-inline: 0;
      pointer-events: none;

      ${euiCanAnimate} {
        ${slideBase}
        animation-name: ${
          direction === 'next' ? slideKeyframes.outToLeft : slideKeyframes.outToRight
        };
      }
    `,
  };
};
