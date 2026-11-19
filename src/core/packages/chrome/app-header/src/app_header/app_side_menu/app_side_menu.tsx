/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { css } from '@emotion/react';
import { useObservable } from '@kbn/use-observable';
import { useChromeService } from '@kbn/core-chrome-browser-context';
import { SECONDARY_MENU_DOCK_MIN_PANEL_WIDTH } from '@kbn/ui-side-navigation';
import { useIsSecondaryAppHeader } from '../secondary_app_header_scope';
import { AppSideMenuContext, type AppSideMenuPlacement } from './app_side_menu_context';
import {
  AppSideMenuFrame,
  AppSideMenuPinButton,
  AppSideMenuToggle,
  type AppSideMenuContent,
} from './app_side_menu_toggle';

const IS_PINNED_STORAGE_KEY = 'core.chrome.isAppSideMenuPinned';

export interface AppSideMenuProps {
  /** Rendered in the menu's title row, e.g. the app's own selector. */
  title?: ReactNode;
  ariaLabel: string;
  /** The menu body, which owns its scrolling and keyboard navigation. A render function places the pin button itself. */
  content: AppSideMenuContent;
  /** The app's pages, including their `AppHeader`. */
  children: ReactNode;
}

/** Docked in Chrome's application panel, sharing the primary menu's pin state. */
const ChromeHostedSideMenu = ({ title, ariaLabel, content, children }: AppSideMenuProps) => {
  const { secondaryNav } = useChromeService();
  const isDocked$ = useMemo(() => secondaryNav.getIsDocked$(), [secondaryNav]);
  const canDock$ = useMemo(() => secondaryNav.getCanDock$(), [secondaryNav]);
  const dockTarget$ = useMemo(() => secondaryNav.getDockTarget$(), [secondaryNav]);
  const isDocked = useObservable(isDocked$, false);
  const canDock = useObservable(canDock$, false);
  const dockTarget = useObservable(dockTarget$, null);
  const pin = useCallback(() => secondaryNav.setIsPinned(true), [secondaryNav]);
  const unpin = useCallback(() => secondaryNav.setIsPinned(false), [secondaryNav]);

  useLayoutEffect(() => secondaryNav.registerAppMenu(), [secondaryNav]);

  const placement = useMemo<AppSideMenuPlacement>(
    () => ({
      leading: isDocked ? undefined : (
        <AppSideMenuToggle
          title={title}
          ariaLabel={ariaLabel}
          content={content}
          onPin={canDock ? pin : undefined}
        />
      ),
    }),
    [isDocked, canDock, title, ariaLabel, content, pin]
  );

  return (
    <AppSideMenuContext.Provider value={placement}>
      {children}
      {isDocked &&
        dockTarget &&
        createPortal(
          <AppSideMenuFrame
            variant="panel"
            title={title}
            ariaLabel={ariaLabel}
            content={content}
            pinButton={<AppSideMenuPinButton isPinned onClick={unpin} />}
          />,
          dockTarget
        )}
    </AppSideMenuContext.Provider>
  );
};

const readIsPinned = (): boolean => {
  try {
    return localStorage.getItem(IS_PINNED_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
};

const usePersistedIsPinned = (): [boolean, (isPinned: boolean) => void] => {
  const [isPinned, setIsPinnedState] = useState(readIsPinned);
  const setIsPinned = useCallback((next: boolean) => {
    setIsPinnedState(next);
    try {
      localStorage.setItem(IS_PINNED_STORAGE_KEY, String(next));
    } catch {
      // Storage can be unavailable; the state still applies to this page.
    }
  }, []);
  return [isPinned, setIsPinned];
};

const useElementWidth = (element: HTMLElement | null): number | undefined => {
  const [width, setWidth] = useState<number>();

  useLayoutEffect(() => {
    if (!element) return;
    setWidth(element.offsetWidth);
    const resizeObserver = new ResizeObserver(([entry]) => {
      setWidth(entry.borderBoxSize?.[0]?.inlineSize ?? element.offsetWidth);
    });
    resizeObserver.observe(element);
    return () => resizeObserver.disconnect();
  }, [element]);

  return width;
};

const selfHostedStyles = {
  root: css`
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    height: 100%;
    min-height: 0;
    min-width: 0;
  `,
  // The header's bottom border overlaps the row by its width, so it paints above the row.
  header: css`
    position: relative;
    z-index: 1;
  `,
  row: css`
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
  `,
  content: css`
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
  `,
};

/** Lays out its own header, docked menu, and content, e.g. in the secondary slot. */
const SelfHostedSideMenu = ({ title, ariaLabel, content, children }: AppSideMenuProps) => {
  const [isPinned, setIsPinned] = usePersistedIsPinned();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(root);
  const canDock = width !== undefined && width >= SECONDARY_MENU_DOCK_MIN_PANEL_WIDTH;
  const isDocked = isPinned && canDock;

  const placement = useMemo<AppSideMenuPlacement>(
    () => ({
      portalTarget: isDocked ? headerTarget : null,
      leading: isDocked ? undefined : (
        <AppSideMenuToggle
          title={title}
          ariaLabel={ariaLabel}
          content={content}
          onPin={canDock ? () => setIsPinned(true) : undefined}
        />
      ),
    }),
    [isDocked, canDock, headerTarget, title, ariaLabel, content, setIsPinned]
  );

  // The content keeps its position among the row's children, so docking never remounts the app.
  return (
    <AppSideMenuContext.Provider value={placement}>
      <div css={selfHostedStyles.root} ref={setRoot}>
        <div css={selfHostedStyles.header} ref={setHeaderTarget} />
        <div css={selfHostedStyles.row}>
          {isDocked ? (
            <AppSideMenuFrame
              variant="panel"
              title={title}
              ariaLabel={ariaLabel}
              content={content}
              pinButton={<AppSideMenuPinButton isPinned onClick={() => setIsPinned(false)} />}
            />
          ) : null}
          <div css={selfHostedStyles.content}>{children}</div>
        </div>
      </div>
    </AppSideMenuContext.Provider>
  );
};

/**
 * An app-owned secondary menu, shown like the primary nav's: docked below the app header when
 * pinned and there is room, otherwise opened from a toggle at the start of the app header.
 */
export const AppSideMenu = (props: AppSideMenuProps) => {
  const chrome = useChromeService();
  const isSecondary = useIsSecondaryAppHeader();
  const chromeStyle$ = useMemo(() => chrome.getChromeStyle$(), [chrome]);
  const chromeStyle = useObservable(chromeStyle$, chrome.getChromeStyle());

  return !isSecondary && chromeStyle === 'project' ? (
    <ChromeHostedSideMenu {...props} />
  ) : (
    <SelfHostedSideMenu {...props} />
  );
};
