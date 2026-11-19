/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useObservable } from '@kbn/use-observable';
import { useChromeService } from '@kbn/core-chrome-browser-context';
import { useChromeApplicationPanelWidth, useLayoutUpdate } from '@kbn/ui-chrome-layout';
import {
  getActiveItems,
  SECONDARY_MENU_DOCK_MIN_PANEL_WIDTH,
  SecondaryNavigation,
  SIDE_PANEL_WIDTH,
} from '@kbn/ui-side-navigation';
import { useNavigationItems } from './use_navigation_items';
import { SecondaryNavHeaderToggle } from './secondary_nav_header_toggle';

const unpinLabel = i18n.translate('core.ui.chrome.secondaryNav.unpinLabel', {
  defaultMessage: 'Unpin the menu',
});

const dockTargetStyles = css`
  display: flex;
  height: 100%;
`;

/** The docked column an app-owned `AppSideMenu` portals into. */
const AppMenuDockTarget = () => {
  const { secondaryNav } = useChromeService();
  return (
    <div
      css={dockTargetStyles}
      data-test-subj="chromeAppMenuDockTarget"
      ref={secondaryNav.setDockTarget}
    />
  );
};

/**
 * The secondary menu: an app-owned `AppSideMenu` if the primary app renders one, otherwise the
 * active nav item's menu. Docked on the left of the application panel, below the app header, when
 * pinned and the panel is wide enough; otherwise opened from a toggle at the start of the app header.
 */
export const ApplicationSecondaryNav = () => {
  const { secondaryNav } = useChromeService();
  const updateLayout = useLayoutUpdate();
  const state = useNavigationItems();
  const isPinned$ = useMemo(() => secondaryNav.getIsPinned$(), [secondaryNav]);
  const isPinned = useObservable(isPinned$, true);
  const hasAppMenu$ = useMemo(() => secondaryNav.getHasAppMenu$(), [secondaryNav]);
  const hasAppMenu = useObservable(hasAppMenu$, false);
  const panelWidth = useChromeApplicationPanelWidth();

  const activeItemId = state?.activeItemId;
  const navItem = useMemo(() => {
    if (!state) return undefined;
    const { primaryItem } = getActiveItems(state.navItems, state.activeItemId);
    return primaryItem?.sections?.length ? primaryItem : undefined;
  }, [state]);
  const item = hasAppMenu ? undefined : navItem;

  const canDock = panelWidth !== undefined && panelWidth >= SECONDARY_MENU_DOCK_MIN_PANEL_WIDTH;
  const isDocked = (hasAppMenu || !!item) && isPinned && canDock;

  const pin = useCallback(() => secondaryNav.setIsPinned(true), [secondaryNav]);
  const unpin = useCallback(() => secondaryNav.setIsPinned(false), [secondaryNav]);

  useLayoutEffect(() => {
    updateLayout({ applicationNavigationWidth: isDocked ? SIDE_PANEL_WIDTH : 0 });
    secondaryNav.setIsDocked(isDocked);
    secondaryNav.setCanDock(canDock);
  }, [isDocked, canDock, updateLayout, secondaryNav]);

  useLayoutEffect(() => {
    secondaryNav.setHeaderToggle(
      item && !isDocked ? (
        <SecondaryNavHeaderToggle
          item={item}
          activeItemId={activeItemId}
          onPin={canDock ? pin : undefined}
        />
      ) : null
    );
  }, [secondaryNav, item, activeItemId, isDocked, canDock, pin]);

  useEffect(
    () => () => {
      secondaryNav.setHeaderToggle(null);
      secondaryNav.setIsDocked(false);
      secondaryNav.setCanDock(false);
    },
    [secondaryNav]
  );

  if (!isDocked) {
    return null;
  }

  if (!item) {
    return <AppMenuDockTarget />;
  }

  return (
    <SecondaryNavigation
      variant="panel"
      item={item}
      activeItemId={activeItemId}
      headerAction={
        <EuiToolTip content={unpinLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            aria-label={unpinLabel}
            color="text"
            data-test-subj="chromeSecondaryNavUnpin"
            iconType="pinFill"
            onClick={unpin}
            size="xs"
          />
        </EuiToolTip>
      }
    />
  );
};
