/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, distinctUntilChanged, map, takeUntil, type Observable } from 'rxjs';
import { createMemoryHistory, type History, type Location } from 'history';
import type {
  App,
  NavigateToAppOptions,
  SecondaryApplicationStart,
} from '@kbn/core-application-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import { CoreScopedHistory } from './scoped_history';
import type { SecondarySession } from './ui';
import { appendAppPath, parseAppUrl } from './utils';

const TWO_PANEL_SESSION_KEY = 'twoPanel:poc:secondary';
const SECONDARY_APP_ID = 'agent_builder';

interface SavedSecondaryState {
  appId: string;
  path: string;
  isOpen: boolean;
}

const readSavedSecondary = (storageKey: string): SavedSecondaryState | null => {
  const raw = window.sessionStorage.getItem(storageKey);
  if (!raw) {
    return null;
  }
  const parsed = JSON.parse(raw) as Partial<SavedSecondaryState>;
  if (!parsed.appId || parsed.path === undefined) {
    return null;
  }
  return { appId: parsed.appId, path: parsed.path, isOpen: parsed.isOpen !== false };
};

const writeSavedSecondary = (storageKey: string, state: SavedSecondaryState) => {
  window.sessionStorage.setItem(storageKey, JSON.stringify(state));
};

const findAppIdForPathname = (pathname: string, apps: Map<string, App<any>>) =>
  [...apps.values()].find((app) => {
    const route = app.appRoute || `/app/${app.id}`;
    return pathname === route || pathname.startsWith(`${route}/`);
  })?.id;

const getRelativeAppPath = (location: Location<unknown>, appRoute: string): string => {
  const relPath = location.pathname.startsWith(appRoute)
    ? location.pathname.slice(appRoute.length)
    : location.pathname;
  return `${relPath}${location.search}${location.hash}`;
};

const withCollapsedSidebar = (path: string): string => {
  const url = new URL(path || '/', 'http://kibana.local');
  if (!url.searchParams.has('sidebarCollapsed')) {
    url.searchParams.set('sidebarCollapsed', 'true');
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

export interface SecondaryControllerDeps {
  allApps: Map<string, App<any>>;
  availableApps: Map<string, App<any>>;
  basePath: HttpStart['basePath'];
  history?: History<any>;
  stop$: Observable<void>;
  resolveTargetPath: (appId: string, path?: string, deepLinkId?: string) => string | undefined;
  navigateToApp: (appId: string, options?: NavigateToAppOptions) => Promise<void>;
  navigateToUrl: (url: string) => Promise<void>;
}

export interface SecondaryController {
  contract: SecondaryApplicationStart;
  session$: BehaviorSubject<SecondarySession | null>;
  tryRouteAppNavigation: (appId: string, options: NavigateToAppOptions) => Promise<boolean>;
  stop: () => void;
}

export function createSecondaryController({
  allApps,
  availableApps,
  basePath,
  history,
  stop$,
  resolveTargetPath,
  navigateToApp,
  navigateToUrl,
}: SecondaryControllerDeps): SecondaryController {
  const session$ = new BehaviorSubject<SecondarySession | null>(null);
  const storageKey = `${TWO_PANEL_SESSION_KEY}:${basePath.get()}`;

  const close = () => {
    const active = session$.value;
    if (active) {
      writeSavedSecondary(storageKey, {
        appId: active.appId,
        path: getRelativeAppPath(active.memoryHistory.location, active.appRoute),
        isOpen: false,
      });
      active.unlisten();
      session$.next(null);
    } else {
      const saved = readSavedSecondary(storageKey);
      if (saved?.isOpen) {
        writeSavedSecondary(storageKey, { ...saved, isOpen: false });
      }
    }
  };

  const promote = async () => {
    const active = session$.value;
    if (!active) {
      return;
    }
    const route = getRelativeAppPath(active.memoryHistory.location, active.appRoute);
    close();
    await navigateToApp(active.appId, { path: route });
  };

  const open = (appId: string, options?: { path?: string }) => {
    const app = availableApps.get(appId);
    if (!app?.secondary?.mount) {
      return;
    }

    const appRoute = app.appRoute || `/app/${app.id}`;
    // Never mount the same app in both primary and secondary panels.
    const currentPathname = history?.location?.pathname;
    if (currentPathname && findAppIdForPathname(currentPathname, availableApps) === appId) {
      close();
      return;
    }

    const existing = session$.value;
    if (existing && existing.appId === appId) {
      if (options?.path !== undefined) {
        existing.memoryHistory.push(appendAppPath(existing.appRoute, options.path));
      }
      return;
    }

    existing?.unlisten();

    const saved = readSavedSecondary(storageKey);
    const savedPath = saved?.appId === appId ? saved.path : undefined;
    const initialPath = withCollapsedSidebar(options?.path ?? savedPath ?? app.defaultPath ?? '');
    const initialEntry = appendAppPath(appRoute, initialPath);
    const memoryHistory = createMemoryHistory<any>({ initialEntries: [initialEntry] });
    // Memory history has no basename; prepend basePath so hrefs match browser history
    // (including dev random basePath and /s/<space>).
    const baseCreateHref = memoryHistory.createHref.bind(memoryHistory);
    memoryHistory.createHref = (location) => basePath.prepend(baseCreateHref(location));

    const scopedHistory = new CoreScopedHistory(memoryHistory, appRoute);
    const saveRoute = () =>
      writeSavedSecondary(storageKey, {
        appId,
        path: getRelativeAppPath(memoryHistory.location, appRoute),
        isOpen: true,
      });
    const unlisten = memoryHistory.listen(saveRoute);
    saveRoute();

    session$.next({
      appId,
      appRoute,
      mount: app.secondary.mount,
      memoryHistory,
      scopedHistory,
      unlisten,
    });
  };

  const openBeside = async (url: string) => {
    const appInfo = parseAppUrl(url, basePath, allApps);
    if (!appInfo) {
      await navigateToUrl(url);
      return;
    }
    if (appInfo.app === SECONDARY_APP_ID) {
      await navigateToApp(appInfo.app, { path: appInfo.path });
      return;
    }

    const wasArcPrimary =
      history !== undefined &&
      findAppIdForPathname(history.location.pathname, availableApps) === SECONDARY_APP_ID;
    const arcRoute = availableApps.get(SECONDARY_APP_ID)?.appRoute || `/app/${SECONDARY_APP_ID}`;
    const arcPath = wasArcPrimary
      ? withCollapsedSidebar(getRelativeAppPath(history.location, arcRoute))
      : undefined;

    await navigateToApp(appInfo.app, { path: appInfo.path });

    if (
      arcPath !== undefined &&
      history !== undefined &&
      findAppIdForPathname(history.location.pathname, availableApps) !== SECONDARY_APP_ID
    ) {
      open(SECONDARY_APP_ID, { path: arcPath });
    }
  };

  const tryRouteAppNavigation = async (
    appId: string,
    { deepLinkId, path, state, replace = false, openInNewTab = false }: NavigateToAppOptions
  ): Promise<boolean> => {
    const active = session$.value;
    if (!active || active.appId !== appId || openInNewTab) {
      return false;
    }
    // Root app link (bare /app/<id> or /app/<id><defaultPath>, as generated by left nav in
    // to_nav_link.ts) promotes the open panel conversation to full width; deeper internal routes
    // stay inside the panel's memory history.
    const defaultPath = availableApps.get(appId)?.defaultPath;
    if (
      !deepLinkId &&
      (path === undefined || (defaultPath !== undefined && path === defaultPath))
    ) {
      await promote();
      return true;
    }
    const targetUrl = appendAppPath(
      active.appRoute,
      resolveTargetPath(appId, path, deepLinkId) ?? ''
    );
    if (replace) {
      active.memoryHistory.replace(targetUrl, state);
    } else {
      active.memoryHistory.push(targetUrl, state);
    }
    return true;
  };

  const initialPrimaryAppId = history?.location
    ? findAppIdForPathname(history.location.pathname, availableApps)
    : undefined;
  const unlistenRootHistory =
    typeof history?.listen === 'function'
      ? history.listen((location) => {
          const active = session$.value;
          if (active && findAppIdForPathname(location.pathname, availableApps) === active.appId) {
            close();
          }
        })
      : undefined;

  const saved = readSavedSecondary(storageKey);
  if (saved?.isOpen) {
    if (initialPrimaryAppId === saved.appId) {
      writeSavedSecondary(storageKey, { ...saved, isOpen: false });
    } else {
      open(saved.appId, { path: saved.path });
    }
  }

  return {
    contract: {
      open,
      close,
      isOpen: () => session$.value !== null,
      isOpen$: session$.pipe(
        map((session) => session !== null),
        distinctUntilChanged(),
        takeUntil(stop$)
      ),
      promote,
      openBeside,
    },
    session$,
    tryRouteAppNavigation,
    stop: () => {
      unlistenRootHistory?.();
      session$.value?.unlisten();
      session$.complete();
    },
  };
}
