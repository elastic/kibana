/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css, keyframes } from '@emotion/react';
import { euiCanAnimate } from '@elastic/eui';

export const ROOT_PANEL_CLASS = 'kbnContextSwitcher__panel--root';
export const SPACES_PANEL_CLASS = 'kbnContextSwitcher__panel--spaces';

/**
 * `EuiContextMenu` slides panels by a hard-coded 256px, regardless of their actual width.
 * Since our panels fill the popover (wider than 256px), the outgoing and incoming panels overlap
 * while transitioning. These keyframes slide by 100% of the panel's own width instead, so the
 * panels sit edge to edge.
 */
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

/**
 * While transitioning `EuiContextMenu` renders exactly two panels: the outgoing one first
 * and the incoming one last. A lone panel (idle state) is both first and last child, so it
 * is never matched and keeps no animation.
 *
 * Only `animation-name` is overridden; EUI keeps owning the duration, easing and fill mode.
 */
const outgoing = ':first-child:not(:last-child)';
const incoming = ':last-child:not(:first-child)';

export const contextMenuStyles = css`
  inline-size: 100%;
  max-inline-size: 100%;

  ${euiCanAnimate} {
    /**
     * transitioning from root -> spaces 
     */
    & > .${ROOT_PANEL_CLASS}${outgoing} {
      animation-name: ${slideKeyframes.outToLeft};
    }
    & > .${SPACES_PANEL_CLASS}${incoming} {
      animation-name: ${slideKeyframes.inFromRight};
    }

    /**
     * transitioning from spaces -> root 
     */
    & > .${SPACES_PANEL_CLASS}${outgoing} {
      animation-name: ${slideKeyframes.outToRight};
    }
    & > .${ROOT_PANEL_CLASS}${incoming} {
      animation-name: ${slideKeyframes.inFromLeft};
    }
  }
`;
