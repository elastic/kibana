/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import type { CoreTheme } from '@kbn/core-theme-browser';
import type { AppUnmount } from './app_mount';
import type { ScopedHistory } from './scoped_history';

/**
 * The app open in the secondary slot.
 * @experimental
 */
/**
 * Minimum width of both the primary and the secondary panel when resizing between them.
 * @experimental
 */
export const SECONDARY_APP_MIN_PANEL_WIDTH = 320;

export interface SecondaryAppInfo {
  appId: string;
  /** Path relative to the app's route, including its query, e.g. `/conversations/c1?foo=bar`. */
  path: string;
}

/**
 * The app in the primary slot.
 * @experimental
 */
export interface PrimaryAppInfo {
  appId?: string;
  /** Path relative to the HTTP base path, without the secondary app's segment. */
  path: string;
}

/**
 * Parameters passed to {@link AppSecondary.mount}.
 * @experimental
 */
export interface AppSecondaryMountParameters<HistoryLocationState = unknown> {
  element: HTMLElement;
  theme$: Observable<CoreTheme>;
  /** Scoped to the app's route, like the primary mount's history. It never sees the primary app's URL. */
  history: ScopedHistory<HistoryLocationState>;
  primaryApp$: Observable<PrimaryAppInfo>;
  close(): void;
  /** Moves this app into the primary slot and closes the secondary slot. */
  promote(): void;
}

/**
 * Opts an app in to opening in the secondary slot, alongside the primary app.
 *
 * The secondary mustn't call global chrome APIs (breadcrumbs, document title, execution context),
 * which belong to the primary app.
 *
 * @experimental
 */
export interface AppSecondary<HistoryLocationState = unknown> {
  mount(
    params: AppSecondaryMountParameters<HistoryLocationState>
  ): AppUnmount | Promise<AppUnmount>;
}

/**
 * Options for {@link ApplicationSecondaryStart.open}.
 * @experimental
 */
export interface OpenSecondaryAppOptions {
  /** Path relative to the app's route, optionally with a query. */
  path?: string;
  replace?: boolean;
  state?: unknown;
}
