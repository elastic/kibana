/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import React from 'react';
import { css } from '@emotion/react';
import { euiShadow, type UseEuiTheme } from '@elastic/eui';
import {
  APP_SECONDARY_SCROLL_CONTAINER_ID,
  layoutLevels,
  layoutVar,
  layoutVarName,
} from '../constants';
import type { LayoutAppearance } from '../layout.types';
import { useLayoutConfig } from '../layout_config_context';
import type { EmotionFn } from '../types';

const root =
  (appearance: LayoutAppearance = 'plain'): EmotionFn =>
  (useEuiTheme: UseEuiTheme) => {
    const { euiTheme } = useEuiTheme;
    const isFramed = appearance === 'framed';

    return css`
      grid-area: secondary;
      display: flex;
      flex-direction: column;
      height: calc(
        100% - ${layoutVar('application.marginTop')} - ${layoutVar('application.marginBottom')}
      );
      width: calc(100% - ${layoutVar('application.marginRight')});
      margin-top: ${layoutVar('application.marginTop')};
      margin-bottom: ${layoutVar('application.marginBottom')};
      margin-right: ${layoutVar('application.marginRight')};
      min-width: 0;
      min-height: 0;
      z-index: ${layoutLevels.content};
      position: relative;

      // Scope the application surface contract to this slot so mounted apps stay slot-agnostic.
      ${layoutVarName('application.topBar.height')}: 0px;
      ${layoutVarName('application.bottomBar.height')}: 0px;
      ${layoutVarName('application.content.top')}: ${layoutVar('secondary.top')};
      ${layoutVarName('application.content.bottom')}: ${layoutVar('secondary.bottom')};
      ${layoutVarName('application.content.left')}: ${layoutVar('secondary.left')};
      ${layoutVarName('application.content.right')}: ${layoutVar('secondary.right')};
      ${layoutVarName('application.content.height')}: ${layoutVar('secondary.height')};
      ${layoutVarName('application.content.width')}: ${layoutVar('secondary.width')};

      ${
        isFramed
          ? css`
              background-color: ${euiTheme.colors.backgroundBasePlain};
              border-radius: ${euiTheme.border.radius.frame};
              ${euiShadow(useEuiTheme, 'xs', { border: 'none' })};
              outline: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseFloating};
            `
          : css`
              background-color: ${euiTheme.colors.backgroundBasePlain};
              border-inline-start: ${euiTheme.border.thin};
            `
      }
    `;
  };

export const LayoutSecondary = ({ children }: { children: ReactNode }) => {
  const { appearance } = useLayoutConfig();

  return (
    <div
      id={APP_SECONDARY_SCROLL_CONTAINER_ID}
      css={root(appearance)}
      data-test-subj="kbnChromeLayoutSecondary"
    >
      {children}
    </div>
  );
};
