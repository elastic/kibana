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
import useObservable from 'react-use/lib/useObservable';
import type { ChromeLayoutConfig } from '@kbn/ui-chrome-layout';
import { ChromeLayout, ChromeLayoutConfigProvider } from '@kbn/ui-chrome-layout';
import {
  ApplicationSecondaryNav,
  ChromeComponentsProvider,
  ClassicHeader,
  ChromeHeader,
  ChromeAppHeaderRenderer,
  GridLayoutProjectSideNav,
  HeaderTopBanner,
  ChromelessHeader,
  InlineAppHeaderPortalTarget,
  SecondaryPanel,
  Sidebar,
  useHasChromeAppHeaderContent,
  useHasInlineAppHeader,
  useIsSecondaryNavDocked,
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
    applicationMarginRight: 8,
    applicationMarginBottom: 8,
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
    const secondaryComponent = application.getSecondaryComponent();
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
      const isSecondaryNavDocked = useIsSecondaryNavDocked();
      const footer = useGlobalFooter();
      const sidebarWidth = useSidebarWidth();
      const navigationWidth = useSideNavWidth();
      const secondaryApp = useObservable(application.secondary.currentSecondaryApp$, undefined);
      const secondaryWidth = useObservable(
        application.secondaryWidth$,
        application.getSecondaryWidth()
      );

      const layoutConfigKey = chromeStyle === 'classic' ? 'classic' : 'project';

      const layoutConfig = {
        ...layoutConfigs[layoutConfigKey],
        sidebarWidth,
        navigationWidth,
        secondaryWidth,
      };

      const secondary =
        secondaryApp && secondaryComponent ? (
          <SecondaryPanel width={secondaryWidth} setWidth={application.setSecondaryWidth}>
            {secondaryComponent}
          </SecondaryPanel>
        ) : null;

      // Assign main layout parts first
      let header: ReactNode;
      let navigation: ReactNode;
      let banner: ReactNode;
      let applicationTopBar: ReactNode;
      let applicationNavigation: ReactNode;

      if (chromeVisible) {
        if (chromeStyle === 'classic') {
          header = <ClassicHeader />;
        } else {
          header = <ChromeHeader />;
          if (hasInlineAppHeader) {
            // The docked secondary nav sits below the header, so the inline header moves up.
            if (isSecondaryNavDocked) {
              applicationTopBar = <InlineAppHeaderPortalTarget />;
            }
          } else if (hasChromeAppHeaderContent) {
            applicationTopBar = <ChromeAppHeaderRenderer />;
          }

          navigation = <GridLayoutProjectSideNav />;
          applicationNavigation = <ApplicationSecondaryNav />;
        }
      }

      if (hasHeaderBanner) {
        banner = <HeaderTopBanner position="static" />;
      }

      return (
        <>
          <KibanaGridLayoutGlobalStyles appearance={layoutConfig.appearance ?? 'plain'} />
          <ChromeLayoutConfigProvider value={layoutConfig}>
            <ChromeLayout
              header={header}
              sidebar={<Sidebar />}
              secondary={secondary}
              footer={footer}
              navigation={navigation}
              banner={banner}
              applicationTopBar={applicationTopBar}
              applicationNavigation={applicationNavigation}
            >
              <>
                {!chromeVisible && <ChromelessHeader />}

                <div id="globalBannerList">{appBannerComponent}</div>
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
