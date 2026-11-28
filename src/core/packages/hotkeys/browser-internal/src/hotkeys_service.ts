/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  HotkeyManager,
  areHotkeysEqual,
  type HotkeyCallback,
  type HotkeyOptions,
  type HotkeyRegistrationHandle,
  type RegisterableHotkey,
  type Target,
} from '@tanstack/hotkeys';
import type { Logger } from '@kbn/logging';
import type { CoreContext, CoreService } from '@kbn/core-base-browser-internal';
import type {
  HotkeyDefinition,
  HotkeyHandle,
  HotkeyHandler,
  HotkeyUpdate,
  HotkeysSetup,
  HotkeysStart,
} from '@kbn/core-hotkeys-browser';
import { isCharacterKeyHotkey, isPageWideTarget } from './lib/character_key';
import { createRegistrations$ } from './lib/project_registrations';
import type { KibanaHotkeyMeta } from './lib/hotkey_meta';

/**
 * What the service remembers about a registration it made. Everything that describes the
 * registration itself (keys, options, callback, metadata) is read back from the manager.
 */
interface Entry {
  /** Identifies the registration, so a stale handle cannot remove a newer one with the same id. */
  readonly token: symbol;
  /** The manager's handle. Replaced when the hotkey is rebound, which needs a new registration. */
  handle: HotkeyRegistrationHandle;
  /** `editable` as declared, before accessibility rules are applied. */
  readonly declaredEditable: boolean;
}

const toCallback =
  (handler: HotkeyHandler): HotkeyCallback =>
  (event) =>
    handler(event);

/**
 * `editable` after applying WCAG 2.1.4: a character-key shortcut that listens on the whole page
 * must stay turn-off-able and remappable.
 */
const resolveEditable = (
  declared: boolean,
  keys: RegisterableHotkey,
  target: Target | null | undefined
) => {
  const forced =
    !declared && isCharacterKeyHotkey(keys) && (target == null || isPageWideTarget(target));
  return { editable: declared || forced, forced };
};

/**
 * Core browser-side hotkeys service. A thin layer over the singleton `HotkeyManager` from
 * `@tanstack/hotkeys`, whose `registrations` store stays the single source of truth: the service
 * stamps Kibana metadata onto every registration, and discovery is a projection of that store.
 *
 * @internal
 */
export class HotkeysService implements CoreService<HotkeysSetup, HotkeysStart> {
  private readonly log: Logger;
  private readonly isDev: boolean;
  private readonly entries = new Map<string, Entry>();

  constructor(coreContext: CoreContext) {
    this.log = coreContext.logger.get('hotkeys');
    this.isDev = coreContext.env.mode.dev;
  }

  public setup(): HotkeysSetup {
    return {};
  }

  public start(): HotkeysStart {
    const manager = HotkeyManager.getInstance();
    const registrations$ = createRegistrations$(manager);

    return {
      register: (definition) => this.register(manager, definition),
      registerMany: (definitions) => {
        // Validate everything first so a bad entry cannot leave the others registered.
        definitions.forEach((definition) => this.assertValid(definition));
        const handles = definitions.map((definition) => this.register(manager, definition));
        return () => handles.forEach((handle) => handle.unregister());
      },
      getRegistrations$: () => registrations$,
    };
  }

  /**
   * Unregisters what this service registered. The manager itself is a process-wide singleton that
   * other code may be using, so it is never destroyed here.
   */
  public stop() {
    this.entries.forEach((entry) => entry.handle.unregister());
    this.entries.clear();
  }

  private assertValid({ id }: HotkeyDefinition) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new Error('A hotkey needs a non-empty id, for example "discover:toggleSidebar".');
    }
  }

  private warn(message: string) {
    if (this.isDev) {
      this.log.warn(message);
    }
  }

  private register(manager: HotkeyManager, definition: HotkeyDefinition): HotkeyHandle {
    this.assertValid(definition);
    const { id } = definition;

    // Last registration wins. The earlier one goes first so the replacement does not conflict with it.
    const previous = this.entries.get(id);
    if (previous) {
      this.warn(`Hotkey "${id}" is already registered. The new registration replaces it.`);
      previous.handle.unregister();
      this.entries.delete(id);
    }

    const declaredEditable = definition.editable ?? true;
    const { editable, forced } = resolveEditable(
      declaredEditable,
      definition.keys,
      definition.target
    );
    if (forced) {
      this.warn(
        `Hotkey "${id}" is a character-key shortcut, so it must stay editable (WCAG 2.1.4). ` +
          'Pass a `target` to make it active only while that element has focus.'
      );
    }

    const kibana: KibanaHotkeyMeta = {
      id,
      scope: definition.scope ?? 'context',
      appId: definition.appId,
      featureId: definition.featureId,
      editable,
    };
    const handle = manager.register(definition.keys, toCallback(definition.handler), {
      enabled: definition.enabled ?? true,
      target: definition.target,
      ignoreInputs: definition.ignoreInputs,
      preventDefault: definition.preventDefault,
      meta: {
        name: definition.label,
        description: definition.description,
        group: definition.group,
        kibana,
      },
    });

    // The manager registers nothing for `target: null` (an element that was not found) or for keys
    // it cannot parse, and hands back an inactive handle instead.
    if (!handle.isActive) {
      if (definition.target !== null) {
        this.warn(`Hotkey "${id}" was not registered: its keys are not valid.`);
      }
      return { id, update: () => {}, unregister: () => {} };
    }

    const entry: Entry = { token: Symbol(id), handle, declaredEditable };
    this.entries.set(id, entry);

    const isCurrent = () => this.entries.get(id)?.token === entry.token;
    return {
      id,
      update: (update) => {
        if (isCurrent()) {
          this.update(manager, entry, update);
        }
      },
      unregister: () => {
        if (isCurrent()) {
          entry.handle.unregister();
          this.entries.delete(id);
        }
      },
    };
  }

  private update(manager: HotkeyManager, entry: Entry, update: HotkeyUpdate) {
    const { handle } = entry;
    const registration = manager.registrations.state.get(handle.id);
    if (!registration) {
      return;
    }

    if (update.handler) {
      handle.callback = toCallback(update.handler);
    }

    // Only pass what changes: the manager resets an option that is passed as `undefined`.
    const meta = registration.options.meta;
    const changes: Partial<HotkeyOptions> = {};
    if (update.enabled !== undefined) {
      changes.enabled = update.enabled;
    }
    if (update.label !== undefined || update.description !== undefined) {
      changes.meta = {
        ...meta,
        name: update.label ?? meta?.name,
        description: update.description ?? meta?.description,
      };
    }
    if (Object.keys(changes).length > 0) {
      handle.setOptions(changes);
    }

    if (update.keys !== undefined) {
      this.rebind(manager, entry, update.keys);
    }
  }

  /** The manager cannot change the keys of a registration, so this registers again. */
  private rebind(manager: HotkeyManager, entry: Entry, keys: RegisterableHotkey) {
    const current = manager.registrations.state.get(entry.handle.id);
    const kibana = current?.options.meta?.kibana;
    if (!current || !kibana || areHotkeysEqual(current.hotkey, keys, current.options.platform)) {
      return;
    }

    const { editable, forced } = resolveEditable(entry.declaredEditable, keys, current.target);
    if (forced) {
      this.warn(
        `Hotkey "${kibana.id}" became a character-key shortcut, so it must stay editable (WCAG 2.1.4).`
      );
    }

    // Registered before the old one is removed, so the hotkey keeps working if the new keys are invalid.
    const next = manager.register(keys, current.callback, {
      ...current.options,
      target: current.target,
      meta: {
        ...current.options.meta,
        // The new keys are the new declared keys.
        kibana: { ...kibana, defaultKeys: undefined, editable },
      },
    });
    if (!next.isActive) {
      this.warn(`Hotkey "${kibana.id}" kept its keys: the updated keys are not valid.`);
      return;
    }
    entry.handle.unregister();
    entry.handle = next;
  }
}
