/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import type { AppScopedHotkeys, HotkeyDefinition, HotkeyHandle, HotkeyRegistration } from './types';

/**
 * Setup contract for the hotkeys service.
 *
 * Registration lives on {@link HotkeysStart}. This contract is intentionally empty and reserved
 * for future capability injection, mirroring the shape of other core services.
 *
 * @public
 */
export type HotkeysSetup = Record<string, never>;

/**
 * Start contract for the hotkeys service.
 *
 * @public
 */
export interface HotkeysStart {
  /**
   * Register a hotkey. Returns a handle used to update or unregister it.
   *
   * A `native` hotkey (the default) is listened for by this service. A `3p` hotkey only describes a
   * shortcut that something else listens for, so that discovery UIs can list it.
   *
   * Registrations made from React components should unregister when the component unmounts.
   */
  register(def: HotkeyDefinition): HotkeyHandle;

  /**
   * Register several hotkeys at once. Returns a single function that unregisters all of them.
   */
  registerMany(defs: ReadonlyArray<HotkeyDefinition>): () => void;

  /**
   * Hotkeys for one application. `native` hotkeys registered through the result fire only while
   * the user is in that application, and are registered with `scope: 'app'` and its `appId`.
   *
   * Call `dispose()` on the result when the application unmounts.
   */
  forApp(appId: string): AppScopedHotkeys;

  /**
   * Emits the hotkeys that are currently registered, and again whenever that set, or anything
   * a discovery UI would display about it, changes. Emits the current value on subscribe.
   */
  getRegistrations$(): Observable<ReadonlyArray<HotkeyRegistration>>;
}
