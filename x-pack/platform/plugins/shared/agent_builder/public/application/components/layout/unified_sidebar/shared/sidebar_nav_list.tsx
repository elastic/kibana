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
import { getEbtProps } from '@kbn/ebt-click';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';

import type { SidebarNavItem } from '../../../../route_config';

interface SidebarNavListProps {
  items: SidebarNavItem[];
  isActive: (path: string) => boolean;
  onItemClick?: () => void;
}

export const SidebarNavList: React.FC<SidebarNavListProps> = ({ items, isActive, onItemClick }) => {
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
    <EuiFlexGroup direction="column" gutterSize="l">
      <EuiFlexGroup direction="column" gutterSize="xs">
        {items.map((item) => (
          <EuiFlexItem grow={false} key={item.path}>
            {item.href ? (
              <a
                href={item.href}
                css={baseLinkStyles}
                onClick={onItemClick}
                {...getEbtProps({
                  element: AGENT_BUILDER_UI_EBT.element.sidebar,
                  action: AGENT_BUILDER_UI_EBT.action.navSidebar.SIDEBAR_NAVIGATION_CLICK,
                  detail: item.path.split('/').filter(Boolean).pop() ?? item.path,
                })}
              >
                {item.icon && <EuiIcon type={item.icon} size="s" aria-hidden={true} />}
                {item.label}
              </a>
            ) : (
              <Link
                to={item.path}
                css={isActive(item.path) ? activeLinkStyles : baseLinkStyles}
                onClick={onItemClick}
                {...getEbtProps({
                  element: AGENT_BUILDER_UI_EBT.element.sidebar,
                  action: AGENT_BUILDER_UI_EBT.action.navSidebar.SIDEBAR_NAVIGATION_CLICK,
                  detail: item.path.split('/').filter(Boolean).pop() ?? item.path,
                })}
              >
                {item.icon && <EuiIcon type={item.icon} size="s" aria-hidden={true} />}
                {item.label}
              </Link>
            )}
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiFlexGroup>
  );
};
