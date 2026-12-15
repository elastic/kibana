/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { EuiFlyout, EuiWindowEvent, useEuiTheme, useIsWithinMaxBreakpoint } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_EVENT_TYPES, AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { SuppressChromeBackButton } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { isMac } from '@kbn/shared-ux-utility';

import { useKibana } from '../../hooks/use_kibana';
import { useSidebarCollapsed } from '../../hooks/use_sidebar_collapsed';

import {
  CONDENSED_SIDEBAR_WIDTH,
  SIDEBAR_WIDTH,
  UnifiedSidebar,
} from './unified_sidebar/unified_sidebar';

const sidebarFlyoutLabel = i18n.translate('xpack.agentBuilder.layout.sidebarFlyout.ariaLabel', {
  defaultMessage: 'Agent Builder navigation',
});

interface AppLayoutProps {
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { analytics },
  } = useKibana();
  const [isCondensed, setIsCondensed] = useSidebarCollapsed();
  const isNarrow = useIsWithinMaxBreakpoint('s');
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    setIsFlyoutOpen(false);
  }, [pathname, isNarrow]);

  const closeFlyout = useCallback(() => setIsFlyoutOpen(false), []);

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (
        (event.code === 'Period' || event.key === '.') &&
        (isMac ? event.metaKey : event.ctrlKey)
      ) {
        event.preventDefault();
        if (isNarrow) {
          setIsFlyoutOpen((isOpen) => !isOpen);
          return;
        }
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
    [analytics, isCondensed, isNarrow, setIsCondensed]
  );

  const contentStyles = css`
    overflow: auto;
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
            isCondensed={isNarrow || isCondensed}
            onToggleCondensed={
              isNarrow ? () => setIsFlyoutOpen(true) : () => setIsCondensed((v) => !v)
            }
          />
        }
        pageSideBarProps={{
          minWidth: isNarrow || isCondensed ? CONDENSED_SIDEBAR_WIDTH : SIDEBAR_WIDTH,
        }}
      >
        <KibanaPageTemplate.Section paddingSize="none" grow={true} css={contentStyles}>
          {children}
        </KibanaPageTemplate.Section>
      </KibanaPageTemplate>
      {isNarrow && isFlyoutOpen && (
        <EuiFlyout
          side="left"
          size={SIDEBAR_WIDTH}
          paddingSize="none"
          hideCloseButton
          onClose={closeFlyout}
          aria-label={sidebarFlyoutLabel}
          data-test-subj="agentBuilderSidebarFlyout"
        >
          <UnifiedSidebar isCondensed={false} onToggleCondensed={closeFlyout} />
        </EuiFlyout>
      )}
    </>
  );
};
