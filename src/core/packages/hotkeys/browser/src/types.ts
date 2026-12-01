/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Hotkey, HotkeyOptions, RegisterableHotkey } from '@tanstack/hotkeys';

/**
 * The tier a hotkey belongs to. Drives grouping in discovery UIs, and for `native` hotkeys decides
 * when they can fire.
 *
 * - `global`: active across the entire Kibana shell, independent of the current app.
 * - `app`: active only while the user is in the owning Kibana application (see
 *   {@link HotkeyDescriptor.appId}). Use {@link HotkeysStart.forApp} to register these.
 * - `context`: active while a specific component, screen or overlay is mounted, that is, for as long
 *   as it stays registered.
 *
 * When the same keys are registered in more than one scope, the narrowest scope handles the key
 * press: `context`, then `app`, then `global`. Hotkeys in the same scope all run.
 *
 * @public
 */
export type HotkeyScope = 'global' | 'app' | 'context';

/**
 * Invoked when a registered hotkey fires.
 *
 * @public
 */
export type HotkeyHandler = (event: KeyboardEvent) => void;

/**
 * Metadata that describes a hotkey to the user. This is everything a discovery UI needs and
 * nothing about how the shortcut is executed.
 *
 * @public
 */
export interface HotkeyDescriptor {
  /**
   * Stable, namespaced id in the form `<domain>:<action>` (e.g. `discover:toggleSidebar`).
   *
   * Ids are unique across Kibana. Registering an id that is already registered replaces the
   * earlier registration (last registration wins) and logs a warning in development, so
   * remounting components never throws. Unregistering through a stale handle never removes a
   * newer registration of the same id.
   */
  id: string;
  /**
   * The chord, or sequence of chords, that triggers the hotkey, for example `'Mod+K'`, `'Escape'`
   * or `['G', 'D']` for a sequence.
   *
   * `Mod` is the platform-adaptive primary modifier (⌘ on macOS, Ctrl elsewhere); prefer it over
   * `Meta` / `Control` for cross-platform shortcuts. The raw object form is accepted for keys that
   * cannot be spelled as a string.
   */
  keys: RegisterableHotkey;
  /** Human-readable label shown in discovery UIs. Must be translated with `@kbn/i18n` by the caller. */
  label: string;
  /** Optional longer description. Must be translated with `@kbn/i18n` by the caller. */
  description?: string;
  /** The tier the hotkey belongs to. Defaults to `context`. */
  scope?: HotkeyScope;
  /**
   * Id of the owning application. Required when `scope` is `app`: without it a native hotkey is
   * treated as `global` and a warning is logged in development.
   */
  appId?: string;
  /**
   * Stable, namespaced id that links the hotkey to a product area (e.g. `discover:documentExplorer`).
   * Set at registration only; to change it, unregister and register again.
   */
  featureId?: string;
  /** Optional human-readable heading to group related hotkeys under. Must be translated by the caller. */
  group?: string;
  /** Soft-disable the hotkey without unregistering it. Defaults to `true`. */
  enabled?: boolean;
}

/**
 * A hotkey that Kibana listens for and executes through its own `handler`.
 *
 * @public
 */
export interface NativeHotkeyDefinition extends HotkeyDescriptor {
  /** Discriminant. Optional because `native` is the common case. */
  kind?: 'native';
  /** Invoked when the hotkey fires. */
  handler: HotkeyHandler;
  /**
   * Element to attach the listener to. Defaults to `document`.
   *
   * Binding a character-key shortcut to the element that owns it (an editor, a grid, a panel) makes
   * it active only while that element has focus, which satisfies WCAG 2.1.4 (Character Key
   * Shortcuts) without requiring the user to turn it off or remap it.
   */
  target?: HTMLElement | Document | Window | null;
  /**
   * Whether the hotkey is ignored while focus is inside a text input, textarea or select.
   * When omitted, the library's defaults apply: single keys and Shift/Alt chords are skipped while
   * typing, while `Mod` chords, `Escape`, function keys and media keys still fire.
   */
  ignoreInputs?: HotkeyOptions['ignoreInputs'];
  /**
   * Whether the matching event is prevented from reaching the browser. Enabled by default.
   * `'always'` also keeps the browser action blocked while the hotkey cannot fire, for example
   * when it is disabled, so `Mod+S` does not open the browser's save dialog.
   */
  preventDefault?: HotkeyOptions['preventDefault'];
  /**
   * Whether users may turn off or rebind this hotkey. Defaults to `true`.
   *
   * WCAG 2.1.4 requires that a shortcut made only of character keys (letters, digits, punctuation or
   * symbols, with no `Mod`, `Alt` or `Control`; adding `Shift` does not exempt it) can be turned off,
   * remapped, or is active only while its component has focus. A character-key shortcut that listens
   * on `document` or `window` is therefore always treated as editable: `editable: false` is ignored
   * for it and a warning is logged in development. `Escape`, function keys and chords that include
   * `Mod`, `Alt` or `Control` are not character-key shortcuts and may opt out.
   */
  editable?: boolean;
}

/**
 * A hotkey that something other than Kibana's hotkeys service listens for, for example a code
 * editor with its own keybindings. Registering it only makes it discoverable: Kibana does not
 * listen for the keys, so there is no handler, and users cannot remap or turn it off through Kibana.
 *
 * `keys` describes the trigger that the third party already uses. It is not validated against what
 * the third party actually does, so it must be kept in sync, for example with
 * {@link HotkeyHandle.update}, if the third party lets its users rebind it.
 *
 * @public
 */
export interface ThirdPartyHotkeyDefinition extends HotkeyDescriptor {
  /** Discriminant. */
  kind: '3p';
}

/**
 * Declaration of a hotkey. Discriminate on `kind`: a hotkey that Kibana listens for is `native`
 * (the default), and one that something else listens for is `3p`.
 *
 * @public
 */
export type HotkeyDefinition = NativeHotkeyDefinition | ThirdPartyHotkeyDefinition;

/**
 * A {@link HotkeyDefinition} for {@link AppScopedHotkeys}, which sets `scope` and `appId`.
 *
 * @public
 */
export type AppHotkeyDefinition =
  | Omit<NativeHotkeyDefinition, 'scope' | 'appId'>
  | Omit<ThirdPartyHotkeyDefinition, 'scope' | 'appId'>;

/**
 * The fields of a hotkey that can change after registration. `handler` only applies to `native`
 * hotkeys and is ignored for `3p` ones.
 *
 * @public
 */
export type HotkeyUpdate = Partial<
  Pick<NativeHotkeyDefinition, 'enabled' | 'label' | 'description' | 'keys' | 'handler'>
>;

/**
 * Handle returned from {@link HotkeysStart.register}.
 *
 * @public
 */
export interface HotkeyHandle {
  /** Id from the originating {@link HotkeyDefinition}. */
  readonly id: string;
  /**
   * Update a subset of the definition without re-registering, for example to toggle
   * `enabled` when a capability changes, or to swap in a fresh `handler`.
   * Updates through a handle that has been replaced by a newer registration of the same id are ignored.
   */
  update(partial: HotkeyUpdate): void;
  /** Unregister the hotkey. Safe to call multiple times. */
  unregister(): void;
}

/**
 * A hotkey as seen by discovery UIs: a read-only projection of what is currently registered.
 * It never exposes anything about the underlying matching library.
 *
 * @public
 */
export interface NativeHotkeyRegistration {
  readonly kind: 'native';
  readonly id: string;
  /** The chord or sequence that is currently bound (after any user override). */
  readonly keys: Hotkey;
  /** The chord or sequence declared at registration. Stamped by the service; never set by callers. */
  readonly defaultKeys: Hotkey;
  readonly label: string;
  readonly description?: string;
  readonly scope: HotkeyScope;
  readonly appId?: string;
  readonly featureId?: string;
  readonly group?: string;
  /** Whether the hotkey is currently enabled: declared enabled and not turned off by the user. */
  readonly enabled: boolean;
  /** Whether the user has turned this hotkey off through an override. Implies `enabled: false`. */
  readonly userDisabled: boolean;
  /** Whether users may turn off or rebind this hotkey. Always `true` when `characterKey` is. */
  readonly editable: boolean;
  /**
   * Whether the hotkey is a character-key shortcut that listens on the whole page, which WCAG 2.1.4
   * requires users to be able to turn off or remap. Discovery UIs should surface both controls.
   */
  readonly characterKey: boolean;
}

/**
 * A `3p` hotkey as seen by discovery UIs. It cannot be remapped or turned off through Kibana, so it
 * has no `defaultKeys`, `userDisabled`, `editable` or `characterKey`.
 *
 * @public
 */
export interface ThirdPartyHotkeyRegistration {
  readonly kind: '3p';
  readonly id: string;
  /** The chord or sequence the third party listens for. */
  readonly keys: Hotkey;
  readonly label: string;
  readonly description?: string;
  readonly scope: HotkeyScope;
  readonly appId?: string;
  readonly featureId?: string;
  readonly group?: string;
  /** Whether the hotkey is currently enabled. */
  readonly enabled: boolean;
}

/**
 * Entry in {@link HotkeysStart.getRegistrations$}. Discriminate on `kind`.
 *
 * @public
 */
export type HotkeyRegistration = NativeHotkeyRegistration | ThirdPartyHotkeyRegistration;

/**
 * Registers hotkeys for one application, returned by {@link HotkeysStart.forApp}.
 *
 * Every definition gets `scope: 'app'` and the application's id, so `native` hotkeys only fire
 * while the user is in that application.
 *
 * @public
 */
export interface AppScopedHotkeys {
  /** Register a hotkey for the application. Returns a handle used to update or unregister it. */
  register(definition: AppHotkeyDefinition): HotkeyHandle;
  /** Register several hotkeys at once. Returns a single function that unregisters all of them. */
  registerMany(definitions: ReadonlyArray<AppHotkeyDefinition>): () => void;
  /**
   * Unregister everything registered through this object, for example when the application
   * unmounts. Registering afterwards does nothing. Safe to call multiple times.
   */
  dispose(): void;
}
