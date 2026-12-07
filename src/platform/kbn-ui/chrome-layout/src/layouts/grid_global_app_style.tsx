/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { css, Global } from '@emotion/react';
import { logicalCSS, useEuiTheme, type UseEuiTheme } from '@elastic/eui';
import { APP_MAIN_CONTAINER_ID, APP_MAIN_SCROLL_CONTAINER_ID, layoutVar } from '../constants';
import type { LayoutAppearance } from '../layout.types';

export const globalLayoutStyles = () => {
  return css`
    :root {
      // There is no fixed header in the grid layout.
      --euiFixedHeadersOffset: 0px;
    }

    // Disable document-level scroll; the application area handles it.
    @media screen {
      :root {
        overflow: hidden;
      }
    }
  `;
};

// temporary hacks that need to be removed after better flyout and global sidenav customization support in EUI
// https://github.com/elastic/eui/issues/8820
const globalTempHackStyles = (
  _euiTheme: UseEuiTheme['euiTheme'],
  appearance: LayoutAppearance
) => css`
  body {
    // adjust position of the collapsible side-navigation flyout
    .euiFlyout.euiCollapsibleNav {
      ${logicalCSS('top', layoutVar('application.top', '0px'))};
      ${logicalCSS('left', layoutVar('application.left', '0px'))};
      ${logicalCSS('bottom', layoutVar('application.bottom', '0px'))};
    }

    // overlay mask "belowHeader" should only cover the application area
    .euiOverlayMask[data-relative-to-header='below'] {
      ${logicalCSS('top', layoutVar('application.top', '0px'))};
      ${logicalCSS('left', layoutVar('application.left', '0px'))};
      ${logicalCSS('right', layoutVar('application.right', '0px'))};
      ${logicalCSS('bottom', layoutVar('application.bottom', '0px'))};
      ${appearance === 'framed' && `border-radius: ${_euiTheme.border.radius.frame};`}
    }

    .euiFlyout[class*='right'] {
      // match the application area border-radius on the right edge,
      // but not for side-by-side child flyouts since they aren't positioned at the rightmost edge
      ${
        appearance === 'framed' &&
        `&:not([data-managed-flyout-layout-mode="side-by-side"][data-managed-flyout-level="child"]) {
          border-top-right-radius: ${_euiTheme.border.radius.frame};
          border-bottom-right-radius: ${_euiTheme.border.radius.frame};
          // EUI clips overlay-right flyout shadows with a sharp polygon; round it to match
          // the framed radius so the shadow doesn't square off at the top/bottom-right.
          clip-path: inset(
            0 0 0 -50% round 0 ${_euiTheme.border.radius.frame}
              ${_euiTheme.border.radius.frame} 0
          ) !important;
          .euiFlyoutFooter {
            border-bottom-right-radius: ${_euiTheme.border.radius.frame};
          }
        }
        // Preserve EUI's unclipped shadow when a child flyout is stacked on top.
        &.euiFlyout--hasChild {
          clip-path: none !important;
        }`
      }
    }

    // When overlay is above the header (full-viewport modal style), restore square corners
    // and EUI's original shadow clip; positioning is left to the flyout's reference container.
    .euiOverlayMask[data-relative-to-header='above']
      + [data-euiportal='true']
      .euiFlyout[class*='right'] {
      border-radius: 0;
      clip-path: polygon(-50% 0, 100% 0, 100% 100%, -50% 100%) !important;
    }
  }

  // When responsiveAppArea is enabled, #app-main-container is an EuiBreakpointContainer
  // and push flyouts pad it so container breakpoints react to the flyout width.
  // When the flag is off, keep push padding on #app-main-scroll as before.
  #${APP_MAIN_CONTAINER_ID}[data-eui-breakpoint-container] {
    ${logicalCSS('padding-right', `var(--euiPushFlyoutOffsetInlineEnd, 0px)`)};
    ${logicalCSS('padding-left', `var(--euiPushFlyoutOffsetInlineStart, 0px)`)};
  }
  #${APP_MAIN_CONTAINER_ID}:not([data-eui-breakpoint-container]) > #${APP_MAIN_SCROLL_CONTAINER_ID} {
    ${logicalCSS('padding-right', `var(--euiPushFlyoutOffsetInlineEnd, 0px)`)};
    ${logicalCSS('padding-left', `var(--euiPushFlyoutOffsetInlineStart, 0px)`)};
  }
  #${APP_MAIN_SCROLL_CONTAINER_ID} {
    // application area should have bottom padding when bottom bar is present
    ${logicalCSS('padding-bottom', `var(--euiBottomBarOffset, 0px)`)};
  }
  body {
    // this is a temporary hack to override EUI's body padding with push flyout
    ${logicalCSS('padding-right', `0px !important`)};
    ${logicalCSS('padding-left', `0px !important`)};
    // this is a temporary hack to override EUI's body padding with euibottom bar
    ${logicalCSS('padding-bottom', `0px !important`)};
    // just for consistency with other sides
    ${logicalCSS('padding-top', `0px !important`)};
  }

  // make sure fixed bottom bars are positioned relative to the application area
  .euiBottomBar.euiBottomBar--fixed {
    left: ${layoutVar('application.left', '0px')} !important; /* override EUI inline style */
    right: ${layoutVar('application.right', '0px')} !important; /* override EUI inline style */
    bottom: ${layoutVar('application.bottom', '0px')} !important; /* override EUI inline style */
    border-bottom-left-radius: ${
      appearance === 'framed' ? _euiTheme.border.radius.frame : _euiTheme.border.radius.medium
    } !important;
    border-bottom-right-radius: ${
      appearance === 'framed' ? _euiTheme.border.radius.frame : _euiTheme.border.radius.medium
    } !important;
    box-shadow: ${_euiTheme.shadows.xs.down} !important;
    clip-path: inset(0 -10px -10px -10px) !important;
  }
`;

export interface GridLayoutGlobalStylesProps {
  appearance?: LayoutAppearance;
}

export const GridLayoutGlobalStyles = ({ appearance = 'plain' }: GridLayoutGlobalStylesProps) => {
  const euiTheme = useEuiTheme();

  return (
    <Global styles={[globalLayoutStyles(), globalTempHackStyles(euiTheme.euiTheme, appearance)]} />
  );
};
