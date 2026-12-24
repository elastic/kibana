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
  SecondaryViewMode,
} from '@kbn/core-application-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import { CoreScopedHistory } from './scoped_history';
import type { SecondarySession } from './ui';
import { appendAppPath } from './utils';

const TWO_PANEL_SESSION_KEY = 'twoPanel:poc:secondary';
const TWO_PANEL_LAST_PRIMARY_KEY = 'twoPanel:poc:lastPrimary';

interface SavedSecondaryState {
  appId: string;
  path: string;
  isOpen: boolean;
  mode: SecondaryViewMode;
}

interface SavedPrimaryLocation {
  appId: string;
  path: string;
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
  return {
    appId: parsed.appId,
    path: parsed.path,
    isOpen: parsed.isOpen !== false,
    mode: parsed.mode === 'full' ? 'full' : 'sideBySide',
  };
};

const writeSavedSecondary = (storageKey: string, state: SavedSecondaryState) => {
  window.sessionStorage.setItem(storageKey, JSON.stringify(state));
};

const readSavedPrimary = (storageKey: string): SavedPrimaryLocation | null => {
  const raw = window.sessionStorage.getItem(storageKey);
  if (!raw) {
    return null;
  }
  const parsed = JSON.parse(raw) as Partial<SavedPrimaryLocation>;
  if (!parsed.appId || parsed.path === undefined) {
    return null;
  }
  return { appId: parsed.appId, path: parsed.path };
};

const writeSavedPrimary = (storageKey: string, location: SavedPrimaryLocation) => {
  window.sessionStorage.setItem(storageKey, JSON.stringify(location));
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

export interface SecondaryControllerDeps {
  availableApps: Map<string, App<any>>;
  basePath: HttpStart['basePath'];
  history?: History<any>;
  stop$: Observable<void>;
  resolveTargetPath: (appId: string, path?: string, deepLinkId?: string) => string | undefined;
  navigateToApp: (appId: string, options?: NavigateToAppOptions) => Promise<void>;
}

export interface SecondaryController {
  contract: SecondaryApplicationStart;
  session$: BehaviorSubject<SecondarySession | null>;
  tryRouteAppNavigation: (appId: string, options: NavigateToAppOptions) => Promise<boolean>;
  stop: () => void;
}

export function createSecondaryController({
  availableApps,
  basePath,
  history,
  stop$,
  resolveTargetPath,
  navigateToApp,
}: SecondaryControllerDeps): SecondaryController {
  const session$ = new BehaviorSubject<SecondarySession | null>(null);
  const storageKey = `${TWO_PANEL_SESSION_KEY}:${basePath.get()}`;
  const lastPrimaryStorageKey = `${TWO_PANEL_LAST_PRIMARY_KEY}:${basePath.get()}`;

  const getDockableAppId = (location?: Location<unknown>): string | null => {
    if (!location) {
      return null;
    }
    const appId = findAppIdForPathname(location.pathname, availableApps);
    if (!appId) {
      return null;
    }
    return availableApps.get(appId)?.secondary?.mount ? appId : null;
  };

  const recordPrimaryLocation = (location?: Location<unknown>) => {
    if (!location) {
      return;
    }
    const appId = findAppIdForPathname(location.pathname, availableApps);
    const app = appId ? availableApps.get(appId) : undefined;
    if (!appId || !app || app.secondary?.mount) {
      return;
    }
    const appRoute = app.appRoute || `/app/${app.id}`;
    writeSavedPrimary(lastPrimaryStorageKey, {
      appId,
      path: getRelativeAppPath(location, appRoute),
    });
  };

  const resolveReturnTarget = (): { appId: string; path?: string } | null => {
    const savedPrimary = readSavedPrimary(lastPrimaryStorageKey);
    if (savedPrimary) {
      const savedApp = availableApps.get(savedPrimary.appId);
      if (savedApp && !savedApp.secondary?.mount) {
        return savedPrimary;
      }
    }
    // POC: hardcodes app IDs in Core; Phase 1 should fall back to defaultRoute instead.
    const fallbackAppId =
      ['home', 'discover'].find((id) => {
        const app = availableApps.get(id);
        return Boolean(app && !app.secondary?.mount);
      }) ?? [...availableApps.values()].find((app) => !app.secondary?.mount)?.id;
    return fallbackAppId ? { appId: fallbackAppId } : null;
  };

  const recordDockablePrimaryLocation = (location?: Location<unknown>) => {
    const appId = getDockableAppId(location);
    const app = appId ? availableApps.get(appId) : undefined;
    if (!location || !appId || !app) {
      return;
    }
    const appRoute = app.appRoute || `/app/${app.id}`;
    writeSavedSecondary(storageKey, {
      appId,
      path: getRelativeAppPath(location, appRoute),
      isOpen: false,
      mode: 'full',
    });
  };

  const dockableAppId$ = new BehaviorSubject<string | null>(getDockableAppId(history?.location));
  recordPrimaryLocation(history?.location);
  recordDockablePrimaryLocation(history?.location);

  const close = () => {
    const active = session$.value;
    if (active) {
      writeSavedSecondary(storageKey, {
        appId: active.appId,
        path: getRelativeAppPath(active.memoryHistory.location, active.appRoute),
        isOpen: false,
        mode: 'sideBySide',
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
    writeSavedSecondary(storageKey, {
      appId: active.appId,
      path: route,
      isOpen: false,
      mode: 'full',
    });
    active.unlisten();
    session$.next(null);
    await navigateToApp(active.appId, { path: route });
  };

  const dock = async () => {
    const appId = dockableAppId$.value;
    const app = appId ? availableApps.get(appId) : undefined;
    if (!appId || !app?.secondary?.mount || !history) {
      return;
    }

    const appRoute = app.appRoute || `/app/${app.id}`;
    const route = getRelativeAppPath(history.location, appRoute);
    const target = resolveReturnTarget();
    if (!target) {
      return;
    }

    await navigateToApp(target.appId, { path: target.path });
    if (dockableAppId$.value === appId) {
      return;
    }

    open(appId, { path: route, mode: 'sideBySide' });
  };

  const open = (appId: string, options?: { path?: string; mode?: SecondaryViewMode }) => {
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

    const saved = readSavedSecondary(storageKey);
    const savedPath = saved?.appId === appId ? saved.path : undefined;
    const initialPath = options?.path ?? savedPath ?? app.defaultPath ?? '';
    const targetMode: SecondaryViewMode =
      options?.mode ?? (saved?.appId === appId ? saved.mode : 'sideBySide');

    if (targetMode === 'full') {
      close();
      void navigateToApp(appId, { path: initialPath });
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
        mode: 'sideBySide',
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
          dockableAppId$.next(getDockableAppId(location));
          recordPrimaryLocation(location);
          const active = session$.value;
          if (active && findAppIdForPathname(location.pathname, availableApps) === active.appId) {
            close();
          }
          recordDockablePrimaryLocation(location);
        })
      : undefined;

  const saved = readSavedSecondary(storageKey);
  if (saved?.isOpen && saved.mode === 'sideBySide') {
    if (initialPrimaryAppId === saved.appId) {
      writeSavedSecondary(storageKey, { ...saved, isOpen: false, mode: 'full' });
    } else {
      open(saved.appId, { path: saved.path, mode: 'sideBySide' });
    }
  }

  return {
    contract: {
      open,
      close,
      getCurrentAppId: () => session$.value?.appId ?? null,
      currentAppId$: session$.pipe(
        map((session) => session?.appId ?? null),
        distinctUntilChanged(),
        takeUntil(stop$)
      ),
      isOpen: () => session$.value !== null,
      isOpen$: session$.pipe(
        map((session) => session !== null),
        distinctUntilChanged(),
        takeUntil(stop$)
      ),
      promote,
      canDock: () => dockableAppId$.value !== null,
      canDock$: dockableAppId$.pipe(
        map((appId) => appId !== null),
        distinctUntilChanged(),
        takeUntil(stop$)
      ),
      dock,
    },
    session$,
    tryRouteAppNavigation,
    stop: () => {
      unlistenRootHistory?.();
      session$.value?.unlisten();
      session$.complete();
      dockableAppId$.complete();
    },
  };
}
