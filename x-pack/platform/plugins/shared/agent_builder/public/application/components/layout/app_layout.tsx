/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { AppSideMenu, SuppressChromeBackButton } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';

import { useStripSidebarCollapsedHint } from '../../hooks/use_sidebar_collapsed';
import { UnifiedSidebar, usePersistAgentIdFromPath } from './unified_sidebar/unified_sidebar';

const menuLabel = i18n.translate('xpack.agentBuilder.sidebar.menuLabel', {
  defaultMessage: 'Agent Builder menu',
});

interface AppLayoutProps {
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  useStripSidebarCollapsedHint();
  usePersistAgentIdFromPath();

  const renderMenu = useCallback(
    (pinButton: React.ReactNode) => <UnifiedSidebar headerAction={pinButton} />,
    []
  );

  // Bounded to its container, so the section below scrolls and pins pages' sticky bottom bars.
  const templateStyles = css`
    flex: 1 1 0;
    min-height: 0;
  `;

  const contentStyles = css`
    overflow: auto;
    background-color: ${euiTheme.colors.backgroundBasePlain};
  `;

  return (
    <>
      <SuppressChromeBackButton />
      <AppSideMenu ariaLabel={menuLabel} content={renderMenu}>
        <KibanaPageTemplate
          paddingSize="none"
          restrictWidth={false}
          responsive={[]}
          css={templateStyles}
        >
          <KibanaPageTemplate.Section paddingSize="none" grow={true} css={contentStyles}>
            {children}
          </KibanaPageTemplate.Section>
        </KibanaPageTemplate>
      </AppSideMenu>
    </>
  );
};
