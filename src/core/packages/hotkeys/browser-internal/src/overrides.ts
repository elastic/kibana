/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { of, type Observable } from 'rxjs';
import type { RegisterableHotkey } from '@tanstack/hotkeys';

/**
 * A user's change to one hotkey. It can remap the hotkey, turn it off, or both. A hotkey can only
 * be turned off, never turned on: whether a hotkey is enabled at all stays up to the code that
 * registered it, for example when a capability is missing.
 *
 * Overrides only apply to hotkeys that are `editable`.
 *
 * @internal
 */
export interface HotkeyOverride {
  /** Bind these keys instead of the declared ones. */
  keys?: RegisterableHotkey;
  /** Turn the hotkey off. */
  disabled?: boolean;
}

/**
 * Where the user's overrides come from, such as a user setting. The service keeps the latest map
 * and applies it to hotkeys as they register, so an override can arrive before the plugin that
 * registers its hotkey has loaded. A hotkey with no entry in the map uses its declared keys.
 *
 * @internal
 */
export interface HotkeyOverridesSource {
  readonly overrides$: Observable<ReadonlyMap<string, HotkeyOverride>>;
}

const NO_OVERRIDES: ReadonlyMap<string, HotkeyOverride> = new Map();

/**
 * The source used until something provides one: nobody overrides anything.
 *
 * @internal
 */
export const createEmptyOverridesSource = (): HotkeyOverridesSource => ({
  overrides$: of(NO_OVERRIDES),
});
