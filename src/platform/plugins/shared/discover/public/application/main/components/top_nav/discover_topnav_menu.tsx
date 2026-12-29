/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, {
  type PropsWithChildren,
  createContext,
  useContext,
  useState,
  useLayoutEffect,
  useEffect,
  useCallback,
} from 'react';
import { BehaviorSubject } from 'rxjs';
import useUnmount from 'react-use/lib/useUnmount';
import { EuiPortal } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  ExitFullScreenButton,
  ExitFullScreenButtonKibanaProvider,
} from '@kbn/shared-ux-button-exit-full-screen';
import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import type { AppHeaderShareAction } from '@kbn/app-header';
import type { ChromeBreadcrumbsBadge } from '@kbn/core-chrome-browser';
import useObservable from 'react-use/lib/useObservable';
import type { DiscoverTopNavHookResult } from './use_discover_topnav';
import type { DiscoverCustomizationContext } from '../../../../customizations';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { getReadOnlyBadge } from '../../../discover_router';

/**
 * We handle the top nav menu this way because we need to render it higher in the tree than
 * individual tabs to avoid remounting when switching tabs, which leads to UI flickering,
 * but the menu items are dependent on individual tab state. This approach allows us to
 * update the menu items from lower in the tree without remounting the menu component itself.
 */

const createTopNavMenuContext = () => ({
  topNavMenu$: new BehaviorSubject<AppMenuConfig | undefined>(undefined),
  topNavShare$: new BehaviorSubject<AppHeaderShareAction | undefined>(undefined),
  topNavBadges$: new BehaviorSubject<ChromeBreadcrumbsBadge[] | undefined>(undefined),
  enterFullScreen: undefined as (() => void) | undefined,
});

type DiscoverTopNavMenuContext = ReturnType<typeof createTopNavMenuContext>;

export const discoverTopNavMenuContext =
  createContext<DiscoverTopNavMenuContext>(createTopNavMenuContext());

export const DiscoverTopNavMenuProvider = ({
  customizationContext,
  children,
}: PropsWithChildren<{ customizationContext: DiscoverCustomizationContext }>) => {
  const { chrome, capabilities, core, embeddableEditor } = useDiscoverServices();
  const [topNavMenuContext] = useState<DiscoverTopNavMenuContext>(() => createTopNavMenuContext());
  const [isFullScreen, setIsFullScreen] = useState(false);
  const enterFullScreen = useCallback(() => setIsFullScreen(true), []);
  const exitFullScreen = useCallback(() => setIsFullScreen(false), []);
  const fullScreenEnabled =
    customizationContext.displayMode === 'standalone' && !embeddableEditor.isEmbeddedEditor();

  const topNavBadges = useObservable(
    topNavMenuContext.topNavBadges$,
    topNavMenuContext.topNavBadges$.getValue()
  );

  useEffect(() => {
    if (customizationContext.displayMode === 'embedded') {
      return;
    }

    const readOnlyBadge = getReadOnlyBadge({ capabilities });
    const badges = readOnlyBadge ? [readOnlyBadge] : [];

    if (topNavBadges) {
      badges.push(...topNavBadges);
    }

    chrome.setBreadcrumbsBadges(badges);
  }, [capabilities, chrome, customizationContext.displayMode, topNavBadges]);

  useUnmount(() => {
    topNavMenuContext.topNavBadges$.next(undefined);
    topNavMenuContext.topNavMenu$.next(undefined);
    topNavMenuContext.topNavShare$.next(undefined);
  });

  return (
    <discoverTopNavMenuContext.Provider
      value={{
        ...topNavMenuContext,
        enterFullScreen: fullScreenEnabled ? enterFullScreen : undefined,
      }}
    >
      {children}
      {isFullScreen && (
        <ExitFullScreenButtonKibanaProvider
          coreStart={{ chrome, customBranding: core.customBranding }}
        >
          <EuiPortal>
            <ExitFullScreenButton onExit={exitFullScreen} />
          </EuiPortal>
        </ExitFullScreenButtonKibanaProvider>
      )}
    </discoverTopNavMenuContext.Provider>
  );
};

export const DiscoverTopNavMenu = ({
  topNavBadges,
  topNavMenu,
  shareAction,
}: DiscoverTopNavHookResult) => {
  const { topNavBadges$, topNavMenu$, topNavShare$, enterFullScreen } =
    useContext(discoverTopNavMenuContext);

  useLayoutEffect(() => {
    topNavBadges$.next(topNavBadges);
  }, [topNavBadges, topNavBadges$]);

  useLayoutEffect(() => {
    topNavMenu$.next(
      topNavMenu && enterFullScreen
        ? {
            ...topNavMenu,
            items: [
              ...(topNavMenu.items ?? []),
              {
                id: 'discover-full-screen',
                order: 10,
                label: i18n.translate('discover.localMenu.fullScreenTitle', {
                  defaultMessage: 'Full screen',
                }),
                iconType: 'fullScreen',
                testId: 'discoverFullScreenMode',
                run: enterFullScreen,
              },
            ],
          }
        : topNavMenu
    );
  }, [topNavMenu, topNavMenu$, enterFullScreen]);

  useLayoutEffect(() => {
    topNavShare$.next(shareAction);
  }, [shareAction, topNavShare$]);

  return null;
};
