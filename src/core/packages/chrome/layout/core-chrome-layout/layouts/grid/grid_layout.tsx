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
import type { ChromeLayoutConfig } from '@kbn/ui-chrome-layout';
import { ChromeLayout, ChromeLayoutConfigProvider } from '@kbn/ui-chrome-layout';
import {
  ChromeComponentsProvider,
  ClassicHeader,
  ChromeHeader,
  ChromeAppHeaderRenderer,
  GridLayoutProjectSideNav,
  HeaderTopBanner,
  ChromelessHeader,
  Sidebar,
  useHasChromeAppHeaderContent,
  useHasInlineAppHeader,
} from '@kbn/core-chrome-browser-components';
import type { ChromeComponentsDeps } from '@kbn/core-chrome-browser-components';
import {
  useChromeStyle,
  useIsChromeVisible,
  useSidebarWidth,
  useSideNavWidth,
} from '@kbn/core-chrome-browser-hooks';
import { useGlobalFooter, useHasHeaderBanner } from '@kbn/core-chrome-browser-hooks/internal';
import type { LayoutService, LayoutServiceStartDeps } from '../../layout_service';
import { AppWrapper } from '../../app_containers';
import { APP_FIXED_VIEWPORT_ID } from '../../app_fixed_viewport';
import { KibanaGridLayoutGlobalStyles } from './kibana_grid_global_styles';
import {
  SECONDARY_TOOLBAR_HEIGHT,
  SecondaryPanel,
  SecondaryPanelToolbar,
  useSecondaryPanel,
} from './secondary_panel';

const PROJECT_APPLICATION_MARGIN = 8;

const layoutConfigs: {
  classic: ChromeLayoutConfig;
  project: ChromeLayoutConfig;
} = {
  classic: {
    appearance: 'plain',
    headerHeight: 96,
    bannerHeight: 32,
    sidebarWidth: 0,
    footerHeight: 0,
    navigationWidth: 0,
  },
  project: {
    appearance: 'framed',
    headerHeight: 48,
    bannerHeight: 32,
    /** Start at 0; ChromeAppHeaderRenderer measures and updates this when the slot is used. */
    applicationTopBarHeight: 0,
    sidebarWidth: 0,
    footerHeight: 0,
    navigationWidth: 0,
  },
};

/**
 * Service for providing layout component wired to other core services.
 */
export class GridLayout implements LayoutService {
  constructor(private readonly deps: LayoutServiceStartDeps) {}

  /**
   * Returns a layout component with the provided dependencies
   */
  public getComponent(): React.ComponentType {
    const { application, overlays, http, docLinks, customBranding, notifications } = this.deps;

    const appComponent = application.getComponent();
    const secondary = application.secondary;
    const secondaryComponent = application.getSecondaryComponent?.() ?? null;
    const appBannerComponent = overlays.banners.getComponent();

    const componentDeps: ChromeComponentsDeps = {
      application,
      http,
      docLinks,
      customBranding,
      notifications,
    };

    const GridLayoutContent = React.memo(() => {
      const chromeVisible = useIsChromeVisible();
      const hasHeaderBanner = useHasHeaderBanner();
      const chromeStyle = useChromeStyle();
      const hasInlineAppHeader = useHasInlineAppHeader();
      const hasChromeAppHeaderContent = useHasChromeAppHeaderContent();
      const footer = useGlobalFooter();
      const sidebarWidth = useSidebarWidth();
      const navigationWidth = useSideNavWidth();
      const secondaryPanel = useSecondaryPanel(secondary, navigationWidth, sidebarWidth);

      // Assign main layout parts first
      let header: ReactNode;
      let navigation: ReactNode;
      let banner: ReactNode;
      let applicationTopBar: ReactNode;

      if (chromeVisible) {
        if (chromeStyle === 'classic') {
          header = <ClassicHeader />;
        } else {
          header = <ChromeHeader />;
          if (!hasInlineAppHeader && hasChromeAppHeaderContent) {
            applicationTopBar = <ChromeAppHeaderRenderer />;
          }

          navigation = <GridLayoutProjectSideNav />;
        }
      }

      if (hasHeaderBanner) {
        banner = <HeaderTopBanner position="static" />;
      }

      const layoutConfigKey = chromeStyle === 'classic' ? 'classic' : 'project';
      const frameMargin = chromeStyle === 'classic' ? 0 : PROJECT_APPLICATION_MARGIN;

      const promotedToolbar =
        secondary && secondaryPanel.canDock ? (
          <SecondaryPanelToolbar
            viewMode="full"
            onSelectViewMode={(mode) => {
              if (mode === 'sideBySide') {
                void secondary.dock();
              }
            }}
            onClose={() => void secondary.dock({ open: false })}
          />
        ) : null;

      const usePromotedTopBar = Boolean(promotedToolbar && !applicationTopBar);

      // Project chrome gets top/left spacing from the header and side nav; when either slot is
      // absent, keep the 8px frame margin on that exposed edge.
      const layoutConfig: ChromeLayoutConfig = {
        ...layoutConfigs[layoutConfigKey],
        ...(usePromotedTopBar ? { applicationTopBarHeight: SECONDARY_TOOLBAR_HEIGHT } : {}),
        applicationMarginTop: header ? 0 : frameMargin,
        applicationMarginLeft: navigation ? 0 : frameMargin,
        applicationMarginRight: frameMargin,
        applicationMarginBottom: frameMargin,
        secondaryWidth: secondaryPanel.isOpen ? secondaryPanel.width : 0,
        sidebarWidth,
        navigationWidth,
      };

      const secondarySlot =
        secondary && secondaryComponent && secondaryPanel.isOpen ? (
          <SecondaryPanel
            secondary={secondary}
            gap={PROJECT_APPLICATION_MARGIN}
            isResizing={secondaryPanel.isResizing}
            onResizeStart={secondaryPanel.onResizeStart}
          >
            {secondaryComponent}
          </SecondaryPanel>
        ) : null;

      return (
        <>
          <KibanaGridLayoutGlobalStyles appearance={layoutConfig.appearance ?? 'plain'} />
          <ChromeLayoutConfigProvider value={layoutConfig}>
            <ChromeLayout
              header={header}
              secondary={secondarySlot}
              sidebar={<Sidebar />}
              footer={footer}
              navigation={navigation}
              banner={banner}
              applicationTopBar={usePromotedTopBar ? promotedToolbar : applicationTopBar}
            >
              <>
                {!chromeVisible && <ChromelessHeader />}
                <div id="globalBannerList">{appBannerComponent}</div>
                {promotedToolbar && !usePromotedTopBar && promotedToolbar}
                <AppWrapper chromeVisible={chromeVisible}>
                  <div id={APP_FIXED_VIEWPORT_ID} />
                  {appComponent}
                </AppWrapper>
              </>
            </ChromeLayout>
          </ChromeLayoutConfigProvider>
        </>
      );
    });

    return () => (
      <ChromeComponentsProvider value={componentDeps}>
        <GridLayoutContent />
      </ChromeComponentsProvider>
    );
  }
}
