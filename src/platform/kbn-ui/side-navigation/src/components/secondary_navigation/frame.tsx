/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, type ReactNode } from 'react';
import { useEuiTheme, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

import { TOP_BAR_HEIGHT, TOP_BAR_POPOVER_GAP } from '../../constants';
import { SIDE_PANEL_WIDTH } from '../../hooks/use_layout_width';
import { useMenuHeaderStyle } from '../../hooks/use_menu_header_style';
import { scrollLayoutStyles } from '../../hooks/use_scroll';

export type SecondaryNavigationVariant = 'panel' | 'popover';

const POPOVER_MAX_HEIGHT = `min(37.5rem, calc(100dvh - ${
  (TOP_BAR_HEIGHT + TOP_BAR_POPOVER_GAP) * 2
}px))`;

/**
 * Sizes a secondary menu: `panel` fills its container's height, `popover` is height-bounded.
 * `fixedHeight` gives a popover a definite height, for content that fills it.
 */
export const getSecondaryNavigationStyles = (
  { euiTheme }: UseEuiTheme,
  variant: SecondaryNavigationVariant,
  fixedHeight = false
) => css`
  ${scrollLayoutStyles};
  box-sizing: border-box;
  width: ${SIDE_PANEL_WIDTH}px;
  ${variant === 'panel'
    ? css`
        height: 100%;
        border-inline-end: ${euiTheme.border.thin};
      `
    : css`
        ${fixedHeight ? 'height' : 'max-height'}: ${POPOVER_MAX_HEIGHT};
      `}
`;

export interface SecondaryNavigationFrameProps {
  variant: SecondaryNavigationVariant;
  /** Rendered in the title row, e.g. an app's own selector. Without a title or action, there is no title row. */
  title?: ReactNode;
  ariaLabel: string;
  headerAction?: ReactNode;
  /** App-owned menu content; it owns its scrolling and keyboard navigation. */
  children: ReactNode;
  'data-test-subj'?: string;
}

/**
 * The secondary menu frame (sizing, title row, pin action) around app-owned content.
 */
export const SecondaryNavigationFrame = ({
  variant,
  title,
  ariaLabel,
  headerAction,
  children,
  'data-test-subj': dataTestSubj,
}: SecondaryNavigationFrameProps): JSX.Element => {
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const headerStyle = useMenuHeaderStyle();
  const styles = useMemo(
    () => getSecondaryNavigationStyles(euiThemeContext, variant, true),
    [euiThemeContext, variant]
  );

  const titleRowStyles = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.xs};
    min-width: 0;
  `;

  const titleStyles = css`
    flex: 1 1 auto;
    min-width: 0;
  `;

  const bodyStyles = css`
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
  `;

  return (
    <nav aria-label={ariaLabel} css={styles} data-test-subj={dataTestSubj}>
      {(title || headerAction) && (
        <div css={[headerStyle, titleRowStyles]}>
          <div css={titleStyles}>{title}</div>
          {headerAction}
        </div>
      )}
      <div css={bodyStyles}>{children}</div>
    </nav>
  );
};
