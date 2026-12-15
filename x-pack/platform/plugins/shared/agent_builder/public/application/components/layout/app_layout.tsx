/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';

import { EuiWindowEvent, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { AGENT_BUILDER_EVENT_TYPES, AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { SuppressChromeBackButton } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { isMac } from '@kbn/shared-ux-utility';

import { useKibana } from '../../hooks/use_kibana';
import { useIsHostedAppPath } from '../../hooks/use_hosted_apps';
import { useSidebarCollapsed } from '../../hooks/use_sidebar_collapsed';

import { AgentsHeader } from './agents_header';

import {
  CONDENSED_SIDEBAR_WIDTH,
  SIDEBAR_WIDTH,
  UnifiedSidebar,
} from './unified_sidebar/unified_sidebar';

interface AppLayoutProps {
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { analytics },
  } = useKibana();
  const [isCondensed, setIsCondensed] = useSidebarCollapsed();
  const isHostedAppPath = useIsHostedAppPath();

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (
        (event.code === 'Period' || event.key === '.') &&
        (isMac ? event.metaKey : event.ctrlKey)
      ) {
        event.preventDefault();
        const nextIsCondensed = !isCondensed;
        analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.UiClick, {
          ebt_element: AGENT_BUILDER_UI_EBT.element.sidebar,
          ebt_action: AGENT_BUILDER_UI_EBT.action.navSidebar.SIDEBAR_TOGGLE,
          ebt_detail: nextIsCondensed
            ? AGENT_BUILDER_UI_EBT.detail.sidebarToggle.CONDENSE
            : AGENT_BUILDER_UI_EBT.detail.sidebarToggle.EXPAND,
          element_kind: 'other',
        });
        setIsCondensed(nextIsCondensed);
      }
    },
    [analytics, isCondensed, setIsCondensed]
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
        pageSideBar={
          <UnifiedSidebar
            isCondensed={isCondensed}
            onToggleCondensed={() => setIsCondensed((v) => !v)}
          />
        }
        pageSideBarProps={{
          minWidth: isCondensed ? CONDENSED_SIDEBAR_WIDTH : SIDEBAR_WIDTH,
          css: sidebarStyles,
        }}
      >
        <KibanaPageTemplate.Section paddingSize="none" grow={true} css={contentStyles}>
          <AgentsHeader />
          {children}
        </KibanaPageTemplate.Section>
      </KibanaPageTemplate>
    </>
  );
};
