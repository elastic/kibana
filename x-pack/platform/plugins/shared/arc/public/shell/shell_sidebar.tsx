/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useLocation } from 'react-router-dom';

import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

import { COLLAPSED_SIDEBAR_WIDTH, SIDEBAR_WIDTH, type ShellSidebarState } from './shell_layout';
import { ShellNavList } from './shell_nav_list';
import { useArcShellServices } from './shell_services_context';
import { useAvailableHostedApps } from './use_hosted_apps';
import type { ArcNavItem, ArcResidentAppComponents, ArcResidentNavItem } from '../types';

const toggleSidebarLabel = i18n.translate('xpack.arc.sidebar.toggle', {
  defaultMessage: 'Toggle sidebar',
});

const navigationLabel = i18n.translate('xpack.arc.sidebar.navigationLabel', {
  defaultMessage: 'Arc navigation',
});

interface ShellSidebarProps extends ShellSidebarState {
  /** The resident app's parts of the sidebar. Left out when it is not there or has failed. */
  resident?: Pick<ArcResidentAppComponents, 'SidebarHeader' | 'SidebarSection' | 'navItems'>;
}

/** Arc's sidebar frame: the header with the collapse toggle, the nav list and the resident app's section. */
export const ShellSidebar: React.FC<ShellSidebarProps> = ({
  isCollapsed,
  onToggleCollapsed,
  resident,
}) => {
  const { euiTheme } = useEuiTheme();
  const { pathname } = useLocation();
  const { appTitle } = useArcShellServices();
  const hostedApps = useAvailableHostedApps();

  const navItems = useMemo<ArcResidentNavItem[]>(
    () => [
      ...(resident?.navItems ?? []),
      ...hostedApps.map(({ id, title, icon }) => ({ id, label: title, path: `/${id}`, icon })),
    ],
    [resident?.navItems, hostedApps]
  );

  const isActive = (item: ArcNavItem): boolean => {
    const { isActive: isResidentItemActive, path } = item as ArcResidentNavItem;
    return isResidentItemActive
      ? isResidentItemActive(pathname)
      : pathname === path || pathname.startsWith(`${path}/`);
  };

  const panelStyles = css`
    width: ${isCollapsed ? COLLAPSED_SIDEBAR_WIDTH : SIDEBAR_WIDTH}px;
    height: 100%;
    border-radius: 0;
    display: flex;
    flex-direction: column;
  `;

  // Matches the compact app header beside it: a 48px row plus its 1px bottom border.
  const headerStyles = css`
    gap: ${euiTheme.size.s};
    min-block-size: calc(${euiTheme.size.xxxl} + ${euiTheme.border.width.thin});
    padding: 0 calc(${euiTheme.size.m} + ${euiTheme.size.s});
    flex-grow: 0;
  `;

  const collapsedHeaderStyles = css`
    padding: ${euiTheme.size.s} 0;
    flex-grow: 0;
  `;

  const navStyles = css`
    padding: ${euiTheme.size.base} ${euiTheme.size.base} 0;
  `;

  const sectionStyles = css`
    flex: 1;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
  `;

  const toggleButton = (
    <EuiToolTip content={toggleSidebarLabel} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={isCollapsed ? 'transitionLeftIn' : 'transitionLeftOut'}
        aria-label={toggleSidebarLabel}
        aria-expanded={!isCollapsed}
        color="text"
        size={isCollapsed ? 's' : 'xs'}
        onClick={onToggleCollapsed}
        data-test-subj="arcSidebarToggle"
      />
    </EuiToolTip>
  );

  return (
    <EuiPanel
      css={panelStyles}
      paddingSize="none"
      hasShadow={false}
      hasBorder={false}
      role="navigation"
      aria-label={navigationLabel}
      data-test-subj="arcSidebar"
    >
      {isCollapsed ? (
        <EuiFlexGroup justifyContent="center" css={collapsedHeaderStyles} responsive={false}>
          <EuiFlexItem grow={false}>{toggleButton}</EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <EuiFlexGroup
          alignItems="center"
          justifyContent="spaceBetween"
          css={headerStyles}
          responsive={false}
        >
          <EuiFlexItem grow={true}>
            {resident?.SidebarHeader ? (
              <resident.SidebarHeader />
            ) : (
              <EuiTitle size="xxs">
                <span>{appTitle}</span>
              </EuiTitle>
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{toggleButton}</EuiFlexItem>
        </EuiFlexGroup>
      )}

      {!isCollapsed && (
        <div css={navStyles}>
          <ShellNavList items={navItems} isActive={isActive} />
          {resident && <EuiHorizontalRule margin="s" />}
        </div>
      )}

      {/* Same position in both states, so the resident app's section is not remounted. */}
      <div css={sectionStyles}>
        {resident && <resident.SidebarSection isCollapsed={isCollapsed} />}
      </div>
    </EuiPanel>
  );
};
