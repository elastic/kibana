/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import type { EuiThemeComputed } from '@elastic/eui';
import { EuiText, useEuiTheme } from '@elastic/eui';

const NAV_ITEM_HEIGHT_PX = 32;

/**
 * A nav item: a 32px row with an 8px radius. The current page is a filled light-blue pill. Shared
 * with the saved views list, so every item in the card looks the same.
 */
export const getNavItemCss = (euiTheme: EuiThemeComputed, isActive: boolean) => css`
  display: flex;
  align-items: center;
  width: 100%;
  min-height: ${NAV_ITEM_HEIGHT_PX}px;
  padding: 6px ${euiTheme.size.s};
  border: none;
  border-radius: ${euiTheme.size.s};
  background-color: ${isActive ? euiTheme.colors.backgroundLightPrimary : 'transparent'};
  color: ${isActive ? euiTheme.colors.textPrimary : euiTheme.colors.text};
  font-size: ${euiTheme.font.scale.s * euiTheme.base}px;
  line-height: 20px;
  font-weight: ${isActive ? euiTheme.font.weight.medium : euiTheme.font.weight.regular};
  text-align: start;
  text-decoration: none;
  cursor: pointer;
  &:hover {
    background-color: ${
      isActive
        ? euiTheme.colors.backgroundLightPrimary
        : euiTheme.colors.backgroundBaseInteractiveHover
    };
    text-decoration: none;
  }
  &:focus-visible {
    outline: ${euiTheme.focus.width} solid ${euiTheme.colors.primary};
    outline-offset: -${euiTheme.focus.width};
  }
`;

/** Truncates a nav item's label to one line. */
export const navItemLabelCss = css`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

/** A section heading in the nav card, such as Saved views. */
export const NavSectionTitle: React.FC<{ children: React.ReactNode; id?: string }> = ({
  children,
  id,
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiText
      size="xs"
      color="subdued"
      css={css`
        padding: ${euiTheme.size.xs} ${euiTheme.size.s};
      `}
    >
      <span id={id}>{children}</span>
    </EuiText>
  );
};
