/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import useObservable from 'react-use/lib/useObservable';
import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import type { DiscoverAppMenuItemType } from '@kbn/discover-utils';
import { DISCOVER_APP_ID } from '@kbn/deeplinks-analytics';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import {
  internalStateActions,
  useInternalStateDispatch,
  useInternalStateSelector,
} from '../../state_management/redux';
import {
  enhanceAppMenuItemWithRunAction,
  getBackgroundSearchFlyout,
  getDeleteSessionAppMenuItem,
  getNewSearchAppMenuItem,
  getOpenSearchAppMenuItem,
} from './app_menu_actions';
import { DiscoverTopNavMenu } from './discover_topnav_menu';
import { getTopNavBadges } from './get_top_nav_badges';

/**
 * Sets a top nav menu with only the session-level actions for tab states rendered without the
 * main app, which would otherwise keep showing the menu of the previously rendered tab
 */
export const DiscoverSessionTopNavMenu = () => {
  const services = useDiscoverServices();
  const dispatch = useInternalStateDispatch();
  const appId = useObservable(services.application.currentAppId$);
  const persistedDiscoverSession = useInternalStateSelector(
    (state) => state.persistedDiscoverSession
  );
  const isManaged = Boolean(persistedDiscoverSession?.managed);

  const topNavBadges = useMemo(() => getTopNavBadges({ isManaged }), [isManaged]);

  const topNavMenu = useMemo((): AppMenuConfig => {
    const items: DiscoverAppMenuItemType[] = [];
    const backgroundSearchFlyoutMenuItem = getBackgroundSearchFlyout({ appId, services, dispatch });

    if (backgroundSearchFlyoutMenuItem) {
      items.push(backgroundSearchFlyoutMenuItem);
    }

    if (!services.embeddableEditor.isEmbeddedEditor()) {
      items.push(
        getNewSearchAppMenuItem({
          newSearchUrl: services.locator.getRedirectUrl({}),
          onNewSearch: () => services.application.navigateToApp(DISCOVER_APP_ID),
        }),
        getOpenSearchAppMenuItem({
          onOpenSavedSearch: (discoverSessionId) =>
            dispatch(internalStateActions.openDiscoverSession({ discoverSessionId })),
        })
      );
    }

    const deleteSessionMenuItem = getDeleteSessionAppMenuItem({
      services,
      persistedDiscoverSession,
      dispatch,
    });

    if (deleteSessionMenuItem) {
      items.push(deleteSessionMenuItem);
    }

    return {
      items: items.map((appMenuItem) => enhanceAppMenuItemWithRunAction({ appMenuItem, services })),
    };
  }, [appId, dispatch, persistedDiscoverSession, services]);

  return (
    <DiscoverTopNavMenu
      topNavBadges={topNavBadges}
      topNavMenu={topNavMenu}
      shareAction={undefined}
    />
  );
};
