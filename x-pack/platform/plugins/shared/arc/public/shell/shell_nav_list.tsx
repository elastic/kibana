/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Link } from 'react-router-dom';

import { EuiFlexGroup, EuiFlexItem, EuiIcon, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

import type { ArcNavItem } from '../types';

interface ShellNavListProps {
  items: readonly ArcNavItem[];
  isActive: (item: ArcNavItem) => boolean;
}

/** The list of pages in Arc's sidebar: the resident app's items, then one per hosted app. */
export const ShellNavList: React.FC<ShellNavListProps> = ({ items, isActive }) => {
  const { euiTheme } = useEuiTheme();

  const baseLinkStyles = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.s};
    width: 100%;
    padding: 6px ${euiTheme.size.s};
    border-radius: ${euiTheme.border.radius.control};
    text-decoration: none;
    color: ${euiTheme.components.buttons.textColorText};

    &:hover {
      background-color: ${euiTheme.components.buttons.backgroundEmptyTextHover};
      color: ${euiTheme.components.buttons.textColorText};
      text-decoration: none;
    }
  `;

  const activeLinkStyles = css`
    ${baseLinkStyles}
    background-color: ${euiTheme.components.buttons.backgroundPrimary};
    color: ${euiTheme.components.buttons.textColorPrimary};

    &:hover {
      background-color: ${euiTheme.components.buttons.backgroundPrimaryHover};
      color: ${euiTheme.components.buttons.textColorPrimary};
    }
  `;

  return (
    <EuiFlexGroup direction="column" gutterSize="xs">
      {items.map((item) => {
        const isItemActive = isActive(item);
        return (
          <EuiFlexItem grow={false} key={item.id}>
            <Link
              to={item.path}
              css={isItemActive ? activeLinkStyles : baseLinkStyles}
              aria-current={isItemActive ? 'page' : undefined}
              data-test-subj={`arcNavItem-${item.id}`}
            >
              {item.icon && <EuiIcon type={item.icon} size="s" aria-hidden={true} />}
              {item.label}
            </Link>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
