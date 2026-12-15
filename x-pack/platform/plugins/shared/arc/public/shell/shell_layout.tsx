/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';

import { EuiWindowEvent, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { SuppressChromeBackButton } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { isMac } from '@kbn/shared-ux-utility';

import { useIsHostedAppPath } from './use_hosted_apps';
import { useSidebarCollapsed } from './use_sidebar_collapsed';

export const SIDEBAR_WIDTH = 300;
export const COLLAPSED_SIDEBAR_WIDTH = 64;

export interface ShellSidebarState {
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
}

interface ShellLayoutProps {
  renderSidebar: (state: ShellSidebarState) => React.ReactNode;
  children: React.ReactNode;
}

/** Arc's page frame: the sidebar slot, its collapsed state and the page area. */
export const ShellLayout: React.FC<ShellLayoutProps> = ({ renderSidebar, children }) => {
  const { euiTheme } = useEuiTheme();
  const [isCollapsed, setIsCollapsed] = useSidebarCollapsed();
  const isHostedAppPath = useIsHostedAppPath();

  const onToggleCollapsed = useCallback(() => setIsCollapsed((value) => !value), [setIsCollapsed]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (
        (event.code === 'Period' || event.key === '.') &&
        (isMac ? event.metaKey : event.ctrlKey)
      ) {
        event.preventDefault();
        onToggleCollapsed();
      }
    },
    [onToggleCollapsed]
  );

  const sidebarStyles = css`
    @media (max-width: ${euiTheme.breakpoint.m - 1}px) {
      display: none;
    }
  `;

  // A hosted app scrolls with the page, as it does as an app of its own. Its sticky header needs
  // the page to be the nearest scroll container.
  const contentStyles = css`
    overflow: ${isHostedAppPath ? 'visible' : 'auto'};
    background-color: ${euiTheme.colors.backgroundBasePlain};
  `;

  return (
    <>
      <SuppressChromeBackButton />
      <EuiWindowEvent event="keydown" handler={onKeyDown} />
      <KibanaPageTemplate
        paddingSize="none"
        restrictWidth={false}
        responsive={[]}
        pageSideBar={renderSidebar({ isCollapsed, onToggleCollapsed })}
        pageSideBarProps={{
          minWidth: isCollapsed ? COLLAPSED_SIDEBAR_WIDTH : SIDEBAR_WIDTH,
          css: sidebarStyles,
        }}
      >
        <KibanaPageTemplate.Section paddingSize="none" grow={true} css={contentStyles}>
          {children}
        </KibanaPageTemplate.Section>
      </KibanaPageTemplate>
    </>
  );
};
