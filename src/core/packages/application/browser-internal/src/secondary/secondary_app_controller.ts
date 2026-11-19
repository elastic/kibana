/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, distinctUntilChanged, map, type Observable } from 'rxjs';
import { isEqual } from 'lodash';
import type { Action, History, Location, LocationDescriptorObject } from 'history';
import { createLocation, createPath, parsePath } from 'history';
import {
  SECONDARY_APP_MIN_PANEL_WIDTH,
  type AppSecondary,
  type OpenSecondaryAppOptions,
  type PrimaryAppInfo,
  type SecondaryAppInfo,
} from '@kbn/core-application-browser';
import { PrimaryHistory } from './primary_history';
import { SecondaryHistory } from './secondary_history';
import { SecondaryLocationStore } from './secondary_location_store';
import {
  formatSecondaryUrl,
  getAppIdFromPath,
  parseSecondaryUrl,
  stripUnopenableSecondary,
  type SplitUrl,
  type UrlParts,
} from './secondary_url';

/** App ids allowed to open in the secondary slot. */
export const VALID_SECONDARY_APP_IDS: readonly string[] = ['agent_builder'];

const DEFAULT_WIDTH_PERCENT = 0.3;
const WIDTH_STORAGE_KEY = 'kbn.secondaryApp.width';

/** The secondary panel bounds the width by the space it shares with the primary panel. */
const getMaxWidth = () =>
  Math.max(SECONDARY_APP_MIN_PANEL_WIDTH, window.innerWidth - SECONDARY_APP_MIN_PANEL_WIDTH);

const clampWidth = (width: number) =>
  Math.max(SECONDARY_APP_MIN_PANEL_WIDTH, Math.min(getMaxWidth(), Math.floor(width)));

const readStoredWidth = () => {
  const stored = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
  return clampWidth(
    Number.isFinite(stored) && stored > 0 ? stored : window.innerWidth * DEFAULT_WIDTH_PERCENT
  );
};

const EMPTY: UrlParts = { pathname: '/', search: '', hash: '' };

const toParts = ({
  pathname,
  search,
  hash,
}: {
  pathname: string;
  search: string;
  hash: string;
}) => ({
  pathname,
  search,
  hash,
});

const toSecondaryAppInfo = (secondary: UrlParts | undefined): SecondaryAppInfo | undefined => {
  const appId = secondary && getAppIdFromPath(secondary.pathname);
  if (!secondary || !appId) return undefined;
  return {
    appId,
    path: `${secondary.pathname.slice(`/app/${appId}`.length)}${secondary.search}`,
  };
};

/** Owns secondary app registration, and splits browser URLs into the primary and secondary apps. */
export class SecondaryAppController {
  private readonly secondaries = new Map<string, AppSecondary>();
  private readonly primarySubject = new BehaviorSubject<UrlParts>(EMPTY);
  private readonly secondarySubject = new BehaviorSubject<UrlParts | undefined>(undefined);
  private readonly widthSubject = new BehaviorSubject(readStoredWidth());
  private browserHistory?: History<unknown>;
  private availableAppIds?: Set<string>;
  private registeredAppIds?: Set<string>;

  constructor(private readonly store = new SecondaryLocationStore()) {}

  /** The secondary slot's width. */
  public readonly width$ = this.widthSubject.pipe(distinctUntilChanged());

  public readonly currentSecondaryApp$: Observable<SecondaryAppInfo | undefined> =
    this.secondarySubject.pipe(map(toSecondaryAppInfo), distinctUntilChanged(isEqual));

  public readonly currentSecondaryAppId$: Observable<string | undefined> =
    this.currentSecondaryApp$.pipe(
      map((secondary) => secondary?.appId),
      distinctUntilChanged()
    );

  public readonly primaryApp$: Observable<PrimaryAppInfo> = this.primarySubject.pipe(
    map(({ pathname, search, hash }) => ({
      appId: getAppIdFromPath(pathname),
      path: `${pathname}${search}${hash}`,
    })),
    distinctUntilChanged(isEqual)
  );

  public register(appId: string, secondary: AppSecondary) {
    if (!VALID_SECONDARY_APP_IDS.includes(appId)) {
      throw new Error(
        `App "${appId}" can't open in the secondary slot. Allowed ids: ${VALID_SECONDARY_APP_IDS}`
      );
    }
    this.secondaries.set(appId, secondary);
  }

  public getSecondary(appId: string) {
    return this.secondaries.get(appId);
  }

  /**
   * Restricts secondary apps to those available to the current user. A URL's secondary segment
   * naming any other registered app is stripped.
   */
  public setAvailableAppIds(appIds: string[], registeredAppIds: string[]) {
    this.availableAppIds = new Set(appIds.filter((id) => this.secondaries.has(id)));
    this.registeredAppIds = new Set(registeredAppIds);
    this.sync();
  }

  public getSecondaryAppIds() {
    return [...(this.availableAppIds ?? this.secondaries.keys())];
  }

  /** Wraps `browserHistory` so the router and the primary app only see the primary app's URL. */
  public attach(browserHistory: History<unknown>): History<unknown> {
    this.browserHistory = browserHistory;
    browserHistory.listen((_location, action) => this.sync(action));
    this.sync();
    this.watchUntrackedWrites();
    return new PrimaryHistory(browserHistory, {
      isActive: () => this.isActive,
      toPrimaryLocation: this.toPrimaryLocation,
      toBrowserLocation: this.toBrowserLocation,
    });
  }

  /** Creates a history over the current secondary app's segment. */
  public createSecondaryHistory(): History<unknown> {
    const secondary = this.secondarySubject.value;
    if (!this.browserHistory || !secondary) {
      throw new Error('No secondary app is open');
    }
    const { toSecondaryLocation, secondaryToBrowserLocation } = this;
    return new SecondaryHistory(
      this.browserHistory,
      { toSecondaryLocation, secondaryToBrowserLocation },
      createLocation(secondary)
    );
  }

  public get isActive() {
    return this.secondarySubject.value !== undefined;
  }

  public get currentSecondaryAppId() {
    const secondary = this.secondarySubject.value;
    return secondary && getAppIdFromPath(secondary.pathname);
  }

  public parseUrl(url: UrlParts): SplitUrl {
    return parseSecondaryUrl(url, this.isSecondaryAppId);
  }

  /**
   * Formats an app path relative to the HTTP base path. The open secondary app's own paths
   * target the secondary slot; every other path targets the primary slot.
   */
  public formatAppPath(appPath: string): string {
    const target = toParts(parsePath(appPath));
    const secondary = this.secondarySubject.value;
    if (!secondary) return appPath;
    const formatted =
      getAppIdFromPath(target.pathname) === this.currentSecondaryAppId
        ? formatSecondaryUrl(this.primarySubject.value, { ...target, hash: '' })
        : formatSecondaryUrl(target, secondary);
    return createPath(formatted);
  }

  public toPrimaryLocation = (browserLocation: Location<unknown>): Location<unknown> => {
    if (!browserLocation) return browserLocation;
    return { ...browserLocation, ...this.parseUrl(toParts(browserLocation)).primary };
  };

  public toBrowserLocation = (
    primaryLocation: Location<unknown>
  ): LocationDescriptorObject<unknown> => ({
    ...formatSecondaryUrl(toParts(primaryLocation), this.secondarySubject.value),
    state: primaryLocation.state,
  });

  public toSecondaryLocation = (
    browserLocation: Location<unknown>
  ): Location<unknown> | undefined => {
    const { secondary } = this.parseUrl(toParts(browserLocation));
    return secondary && { ...browserLocation, ...secondary };
  };

  public secondaryToBrowserLocation = (
    secondaryLocation: Location<unknown>
  ): LocationDescriptorObject<unknown> => ({
    ...formatSecondaryUrl(this.primarySubject.value, { ...toParts(secondaryLocation), hash: '' }),
    state: secondaryLocation.state,
  });

  public open = (
    appId: string,
    { path = '', replace = false, state }: OpenSecondaryAppOptions = {}
  ) => {
    if (!this.isSecondaryAppId(appId)) {
      throw new Error(`App "${appId}" can't open in the secondary slot`);
    }
    if (getAppIdFromPath(this.primarySubject.value.pathname) === appId) return;
    const { pathname = '', search = '' } = parsePath(path);
    const secondary: UrlParts = { pathname: `/app/${appId}${pathname}`, search, hash: '' };
    this.write(formatSecondaryUrl(this.primarySubject.value, secondary), { replace, state });
  };

  public close = () => {
    if (!this.isActive) return;
    this.write(this.primarySubject.value);
  };

  public promote = () => {
    const secondary = this.secondarySubject.value;
    if (!secondary) return;
    this.write(secondary);
  };

  public getWidth = () => this.widthSubject.value;

  public setWidth = (width: number) => {
    const next = clampWidth(width);
    if (next === this.widthSubject.value) return;
    this.widthSubject.next(next);
    try {
      window.localStorage.setItem(WIDTH_STORAGE_KEY, String(next));
    } catch {
      // The width still applies for this page when storage is unavailable.
    }
  };

  public stop() {
    this.primarySubject.complete();
    this.secondarySubject.complete();
    this.widthSubject.complete();
  }

  private write(
    url: UrlParts,
    { replace = false, state }: { replace?: boolean; state?: unknown } = {}
  ) {
    const location = { ...url, state };
    if (replace) {
      this.browserHistory?.replace(location);
    } else {
      this.browserHistory?.push(location);
    }
  }

  private isSecondaryAppId = (appId: string) =>
    this.availableAppIds ? this.availableAppIds.has(appId) : this.secondaries.has(appId);

  /** Loads and back/forward are `POP`; core's own writes are `PUSH` or `REPLACE`. */
  private sync(action: Action = 'POP') {
    const location = this.browserHistory?.location;
    if (!this.browserHistory || !location) return;
    const { primary, secondary } = this.parseUrl(toParts(location));
    if (secondary && getAppIdFromPath(primary.pathname) === getAppIdFromPath(secondary.pathname)) {
      this.browserHistory.replace(primary);
      return;
    }
    const { registeredAppIds } = this;
    const stripped =
      !secondary &&
      registeredAppIds &&
      stripUnopenableSecondary(primary, (appId) => registeredAppIds.has(appId));
    if (stripped) {
      this.browserHistory.replace({ ...stripped, state: location.state });
      return;
    }
    if (action !== 'POP') {
      this.store.addOwnEntry(location.key);
    } else if (this.restoreSecondarySearch(primary, secondary, location.key)) {
      return;
    }
    if (secondary) this.store.setLastLocation(secondary);
    if (!isEqual(secondary, this.secondarySubject.value)) {
      this.secondarySubject.next(secondary);
    }
    if (!isEqual(primary, this.primarySubject.value)) {
      this.primarySubject.next(primary);
    }
  }

  /**
   * Restores the secondary app's query when an entry core didn't write kept its path but dropped
   * `_s`, for example a raw `history.pushState` that rebuilt the URL. Returns whether it rewrote the URL.
   */
  private restoreSecondarySearch(
    primary: UrlParts,
    secondary: UrlParts | undefined,
    entryKey: string | undefined
  ) {
    const last = this.store.getLastLocation();
    if (
      !secondary ||
      !last ||
      secondary.search ||
      !last.search ||
      secondary.pathname !== last.pathname ||
      this.store.isOwnEntry(entryKey)
    ) {
      return false;
    }
    this.browserHistory?.replace(formatSecondaryUrl(primary, last));
    return true;
  }

  /**
   * `history` only sees its own writes and `popstate`. Where the Navigation API exists, raw
   * `pushState`/`replaceState` calls are checked too, once `history` has handled its own writes.
   * Closing the secondary app always goes through core, so a raw write that drops its segment
   * gets the open secondary app back.
   */
  private watchUntrackedWrites() {
    const { navigation } = window as Window & { navigation?: EventTarget };
    navigation?.addEventListener('currententrychange', () => {
      setTimeout(this.checkUntrackedWrite);
    });
  }

  private checkUntrackedWrite = () => {
    const { browserHistory } = this;
    if (!browserHistory) return;
    const { pathname, search, hash } = window.location;
    const browserUrl = `${pathname}${search}${hash}`;
    if (browserUrl === browserHistory.createHref(browserHistory.location)) return;
    const basename = browserHistory.createHref({ pathname: '/' }).replace(/\/$/, '');
    if (basename && !pathname.startsWith(basename)) return;
    const { primary, secondary } = this.parseUrl({
      pathname: pathname.slice(basename.length) || '/',
      search,
      hash,
    });
    const open = this.secondarySubject.value;
    if (open && !secondary) {
      browserHistory.replace(formatSecondaryUrl(primary, open));
      return;
    }
    const entryKey = (window.history.state as { key?: string } | null)?.key;
    this.restoreSecondarySearch(primary, secondary, entryKey);
  };
}
