/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Subscription, type Observable } from 'rxjs';
import {
  HotkeyManager,
  areHotkeysEqual,
  findHotkeyConflicts,
  normalizeHotkey,
  validateHotkey,
  type Hotkey,
  type HotkeyCallback,
  type HotkeyRegistrationHandle,
  type RegisterableHotkey,
  type Target,
} from '@tanstack/hotkeys';
import type { Logger } from '@kbn/logging';
import type { CoreContext, CoreService } from '@kbn/core-base-browser-internal';
import type {
  AppScopedHotkeys,
  AppHotkeyDefinition,
  HotkeyDefinition,
  HotkeyHandle,
  HotkeyHandler,
  HotkeyUpdate,
  HotkeysSetup,
  HotkeysStart,
  ThirdPartyHotkeyDefinition,
} from '@kbn/core-hotkeys-browser';
import { isCharacterKeyHotkey, isPageWideTarget } from './lib/character_key';
import { createRegistrations$ } from './lib/project_registrations';
import { ThirdPartyRegistry } from './lib/third_party_registry';
import { areasOverlap, getHotkeyArea, keysConflict, type HotkeyArea } from './lib/conflicts';
import type { KibanaHotkeyMeta } from './lib/hotkey_meta';
import {
  createEmptyOverridesSource,
  type HotkeyOverride,
  type HotkeyOverridesSource,
} from './overrides';

/** @internal */
export interface HotkeysServiceStartDeps {
  /** The id of the application the user is in, or `undefined` while there is none. */
  currentAppId$: Observable<string | undefined>;
  /** Where the user's overrides come from. Defaults to a source with none. */
  overrides?: HotkeyOverridesSource;
}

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
  /** `enabled` as declared, before the user's override is applied. */
  declaredEnabled: boolean;
}

/** The keys as shown to users, or `undefined` if they are not valid. */
const toDisplayKeys = (keys: RegisterableHotkey): Hotkey | undefined => {
  try {
    const normalized = normalizeHotkey(keys);
    return validateHotkey(normalized).valid ? normalized : undefined;
  } catch {
    return undefined;
  }
};

/** The name of the hotkey manager's scope that is active while an application is the current one. */
const appScopeName = (appId: string) => `app:${appId}`;

const toCallback =
  (handler: HotkeyHandler): HotkeyCallback =>
  (event) =>
    handler(event);

interface ResolveParams {
  declaredKeys: RegisterableHotkey;
  declaredEditable: boolean;
  declaredEnabled: boolean;
  target: Target | null | undefined;
  override: HotkeyOverride | undefined;
}

/**
 * What a hotkey should be after combining what its code declared with the user's override.
 *
 * `editable` follows WCAG 2.1.4: a character-key shortcut that listens on the whole page must stay
 * turn-off-able and remappable. Overrides only apply to editable hotkeys.
 */
const resolveState = ({
  declaredKeys,
  declaredEditable,
  declaredEnabled,
  target,
  override,
}: ResolveParams) => {
  const forcedEditable =
    !declaredEditable &&
    isCharacterKeyHotkey(declaredKeys) &&
    (target == null || isPageWideTarget(target));
  const editable = declaredEditable || forcedEditable;
  const applied = editable ? override : undefined;
  const userDisabled = applied?.disabled === true;
  return {
    editable,
    forcedEditable,
    ignoredOverride: !editable && override !== undefined,
    overrideKeys: applied?.keys,
    userDisabled,
    enabled: declaredEnabled && !userDisabled,
  };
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
  private readonly thirdParty = new ThirdPartyRegistry();
  /** Identifies the current `3p` registration of an id, like {@link Entry.token}. */
  private readonly thirdPartyTokens = new Map<string, symbol>();
  private readonly subscription = new Subscription();
  private readonly warnedIgnoredOverrides = new Set<string>();
  private overrides: ReadonlyMap<string, HotkeyOverride> = new Map();

  constructor(coreContext: CoreContext) {
    this.log = coreContext.logger.get('hotkeys');
    this.isDev = coreContext.env.mode.dev;
  }

  public setup(): HotkeysSetup {
    return {};
  }

  public start({
    currentAppId$,
    overrides = createEmptyOverridesSource(),
  }: HotkeysServiceStartDeps): HotkeysStart {
    const manager = HotkeyManager.getInstance();
    const registrations$ = createRegistrations$(manager, this.thirdParty.registrations$);

    // Hotkeys of an application are registered in that application's scope, which is active while
    // the application is the current one. The manager keeps the other scopes' hotkeys suspended.
    let releaseAppScope: (() => void) | undefined;
    this.subscription.add(
      currentAppId$.subscribe((appId) => {
        releaseAppScope?.();
        releaseAppScope =
          appId === undefined ? undefined : manager.activateScope(appScopeName(appId));
      })
    );
    this.subscription.add(() => releaseAppScope?.());

    // The source may emit right away, before anything is registered.
    this.subscription.add(
      overrides.overrides$.subscribe({
        next: (next) => {
          this.overrides = next;
          this.entries.forEach((entry) => this.reconcile(manager, entry));
        },
        error: (error) => this.log.error(`Hotkey overrides are no longer applied: ${error}`),
      })
    );

    const register = (definition: HotkeyDefinition) => this.register(manager, definition);
    const registerMany = (definitions: ReadonlyArray<HotkeyDefinition>) => {
      // Validate everything first so a bad entry cannot leave the others registered.
      definitions.forEach((definition) => this.assertValid(definition));
      const handles = definitions.map(register);
      return () => handles.forEach((handle) => handle.unregister());
    };

    return {
      register,
      registerMany,
      forApp: (appId) => this.forApp(appId, register, registerMany),
      getRegistrations$: () => registrations$,
    };
  }

  /**
   * Unregisters what this service registered. The manager itself is a process-wide singleton that
   * other code may be using, so it is never destroyed here.
   */
  public stop() {
    this.subscription.unsubscribe();
    this.entries.forEach((entry) => entry.handle.unregister());
    this.entries.clear();
    this.thirdParty.clear();
    this.thirdPartyTokens.clear();
  }

  private forApp(
    appId: string,
    register: (definition: HotkeyDefinition) => HotkeyHandle,
    registerMany: (definitions: ReadonlyArray<HotkeyDefinition>) => () => void
  ): AppScopedHotkeys {
    const handles = new Set<HotkeyHandle>();
    let disposed = false;
    const toDefinition = (definition: AppHotkeyDefinition) =>
      ({ ...definition, scope: 'app', appId }) as HotkeyDefinition;

    const scopedRegister = (definition: AppHotkeyDefinition): HotkeyHandle => {
      if (disposed) {
        this.warn(`Hotkey "${definition.id}" was not registered: its app scope was disposed.`);
        return { id: definition.id, update: () => {}, unregister: () => {} };
      }
      const handle = register(toDefinition(definition));
      handles.add(handle);
      return {
        id: handle.id,
        update: (update) => handle.update(update),
        unregister: () => {
          handle.unregister();
          handles.delete(handle);
        },
      };
    };

    return {
      register: scopedRegister,
      registerMany: (definitions) => {
        // Validate everything first so a bad entry cannot leave the others registered.
        definitions.forEach((definition) => this.assertValid(definition));
        const unregisters = definitions.map(scopedRegister);
        return () => unregisters.forEach((handle) => handle.unregister());
      },
      dispose: () => {
        disposed = true;
        handles.forEach((handle) => handle.unregister());
        handles.clear();
      },
    };
  }

  /**
   * Warns, in development, when a hotkey that is about to be registered can be triggered by the same
   * keys as another one that can be active at the same time, which is when the keys are the same or
   * one starts the other, and their areas overlap. Both hotkeys keep working: the hotkey manager
   * lets the most recently activated scope win, and otherwise runs both.
   *
   * Only Kibana's hotkeys are compared, and hotkeys bound to an element only against the ones that
   * can be triggered from the same element.
   */
  private warnAboutConflicts(
    manager: HotkeyManager,
    candidate: {
      id: string;
      keys: RegisterableHotkey;
      area: HotkeyArea;
      /** `undefined` for the whole page. A `3p` hotkey is always for the whole page. */
      target?: Target;
      /** The manager's id of the registration being replaced, which cannot conflict with itself. */
      replacing?: string;
    }
  ) {
    if (!this.isDev) {
      return;
    }
    const { id, keys, area, target, replacing } = candidate;
    const normalized = toDisplayKeys(keys);
    if (!normalized) {
      return;
    }

    const conflicts = new Set<string>();
    try {
      findHotkeyConflicts(keys, {
        target,
        excludeIds: replacing ? [replacing] : [],
        exclude: ({ options }) => {
          const kibana = options.meta?.kibana;
          return !kibana || !areasOverlap(area, getHotkeyArea(kibana));
        },
      }).forEach(({ registration }) => {
        const kibana = registration.options.meta?.kibana;
        if (kibana) {
          conflicts.add(kibana.id);
        }
      });
    } catch {
      // Not being able to look for conflicts is not worth failing a registration for.
    }

    // The manager does not know about `3p` hotkeys, and they are for the whole page.
    if (target === undefined || isPageWideTarget(target)) {
      this.thirdParty.list().forEach((other) => {
        if (areasOverlap(area, getHotkeyArea(other)) && keysConflict(normalized, other.keys)) {
          conflicts.add(other.id);
        }
      });
    }

    conflicts.delete(id);
    if (conflicts.size > 0) {
      this.warn(
        `Hotkey "${id}" (${JSON.stringify(normalized)}) can be triggered by the same keys as ` +
          `${Array.from(conflicts, (other) => `"${other}"`).join(', ')}.`
      );
    }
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

  private warnIfIgnored(id: string, ignored: boolean) {
    if (ignored && !this.warnedIgnoredOverrides.has(id)) {
      this.warnedIgnoredOverrides.add(id);
      this.warn(`Hotkey "${id}" is not editable, so the user's override for it is ignored.`);
    }
  }

  /**
   * Last registration wins, whatever kind the earlier one was. The earlier one goes first so the
   * replacement does not conflict with it.
   */
  private replaceExisting(id: string) {
    const native = this.entries.get(id);
    const hasThirdParty = this.thirdPartyTokens.has(id);
    if (native || hasThirdParty) {
      this.warn(`Hotkey "${id}" is already registered. The new registration replaces it.`);
    }
    native?.handle.unregister();
    this.entries.delete(id);
    this.thirdParty.delete(id);
    this.thirdPartyTokens.delete(id);
  }

  private register(manager: HotkeyManager, definition: HotkeyDefinition): HotkeyHandle {
    this.assertValid(definition);
    if (definition.kind === '3p') {
      return this.registerThirdParty(manager, definition);
    }
    const { id } = definition;
    this.replaceExisting(id);

    const declaredEditable = definition.editable ?? true;
    const declaredEnabled = definition.enabled ?? true;
    const state = resolveState({
      declaredKeys: definition.keys,
      declaredEditable,
      declaredEnabled,
      target: definition.target,
      override: this.overrides.get(id),
    });
    if (state.forcedEditable) {
      this.warn(
        `Hotkey "${id}" is a character-key shortcut, so it must stay editable (WCAG 2.1.4). ` +
          'Pass a `target` to make it active only while that element has focus.'
      );
    }
    this.warnIfIgnored(id, state.ignoredOverride);

    if (definition.scope === 'app' && !definition.appId) {
      this.warn(`Hotkey "${id}" has scope "app" but no appId, so it is active everywhere.`);
    }
    const kibana: KibanaHotkeyMeta = {
      id,
      declaredKeys: definition.keys,
      scope: definition.scope ?? 'context',
      appId: definition.appId,
      featureId: definition.featureId,
      editable: state.editable,
    };
    const registerKeys = (keys: RegisterableHotkey) =>
      manager.register(keys, toCallback(definition.handler), {
        // Conflicts are reported by `warnAboutConflicts`, which knows about areas and `3p` hotkeys.
        conflictBehavior: 'allow',
        enabled: state.enabled,
        scope:
          definition.scope === 'app' && definition.appId
            ? appScopeName(definition.appId)
            : undefined,
        target: definition.target,
        ignoreInputs: definition.ignoreInputs,
        preventDefault: definition.preventDefault,
        meta: {
          name: definition.label,
          description: definition.description,
          group: definition.group,
          kibana,
          kibanaUserDisabled: state.userDisabled,
        },
      });

    if (definition.target !== null) {
      this.warnAboutConflicts(manager, {
        id,
        keys: state.overrideKeys ?? definition.keys,
        area: getHotkeyArea(kibana),
        target: definition.target,
      });
    }
    let handle = registerKeys(state.overrideKeys ?? definition.keys);
    // The manager registers nothing for `target: null` (an element that was not found) or for keys
    // it cannot parse, and hands back an inactive handle instead.
    if (!handle.isActive && definition.target !== null && state.overrideKeys !== undefined) {
      this.warn(`The override for hotkey "${id}" has invalid keys, so its declared keys are used.`);
      handle = registerKeys(definition.keys);
    }
    if (!handle.isActive) {
      if (definition.target !== null) {
        this.warn(`Hotkey "${id}" was not registered: its keys are not valid.`);
      }
      return { id, update: () => {}, unregister: () => {} };
    }

    const entry: Entry = { token: Symbol(id), handle, declaredEditable, declaredEnabled };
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

  private registerThirdParty(
    manager: HotkeyManager,
    definition: ThirdPartyHotkeyDefinition
  ): HotkeyHandle {
    const { id } = definition;
    this.replaceExisting(id);

    const keys = toDisplayKeys(definition.keys);
    if (!keys) {
      this.warn(`Hotkey "${id}" was not registered: its keys are not valid.`);
      return { id, update: () => {}, unregister: () => {} };
    }

    const scope = definition.scope ?? 'context';
    this.warnAboutConflicts(manager, {
      id,
      keys,
      area: getHotkeyArea({ scope, appId: definition.appId }),
    });
    this.thirdParty.set({
      kind: '3p',
      id,
      keys,
      label: definition.label,
      description: definition.description,
      scope,
      appId: definition.appId,
      featureId: definition.featureId,
      group: definition.group,
      enabled: definition.enabled ?? true,
    });
    const token = Symbol(id);
    this.thirdPartyTokens.set(id, token);

    const isCurrent = () => this.thirdPartyTokens.get(id) === token;
    return {
      id,
      update: (update) => {
        if (!isCurrent()) {
          return;
        }
        if (update.handler) {
          this.warn(`Hotkey "${id}" is a third-party hotkey, so it has no handler to update.`);
        }
        const nextKeys = update.keys === undefined ? undefined : toDisplayKeys(update.keys);
        if (update.keys !== undefined && !nextKeys) {
          this.warn(`Hotkey "${id}" kept its keys: the updated keys are not valid.`);
        }
        const current = this.thirdParty.get(id);
        if (nextKeys && current) {
          this.warnAboutConflicts(manager, { id, keys: nextKeys, area: getHotkeyArea(current) });
        }
        // Only pass what changes, so `undefined` does not clear anything.
        this.thirdParty.update(id, {
          ...(update.enabled !== undefined && { enabled: update.enabled }),
          ...(update.label !== undefined && { label: update.label }),
          ...(update.description !== undefined && { description: update.description }),
          ...(nextKeys && { keys: nextKeys }),
        });
      },
      unregister: () => {
        if (isCurrent()) {
          this.thirdParty.delete(id);
          this.thirdPartyTokens.delete(id);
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
    if (update.label !== undefined || update.description !== undefined) {
      const meta = registration.options.meta;
      handle.setOptions({
        meta: {
          ...meta,
          name: update.label ?? meta?.name,
          description: update.description ?? meta?.description,
        },
      });
    }

    if (update.enabled !== undefined) {
      entry.declaredEnabled = update.enabled;
    }
    if (update.enabled !== undefined || update.keys !== undefined) {
      this.reconcile(manager, entry, update.keys);
    }
  }

  /**
   * Makes a registration match what its code declared and what the user overrode. Pass
   * `declaredKeys` when the code declares new keys.
   *
   * The manager cannot change the keys of a registration, so new keys mean registering again.
   */
  private reconcile(manager: HotkeyManager, entry: Entry, declaredKeys?: RegisterableHotkey) {
    const current = manager.registrations.state.get(entry.handle.id);
    const kibana = current?.options.meta?.kibana;
    if (!current || !kibana) {
      return;
    }

    const { platform } = current.options;
    const declared = declaredKeys ?? kibana.declaredKeys;
    const state = resolveState({
      declaredKeys: declared,
      declaredEditable: entry.declaredEditable,
      declaredEnabled: entry.declaredEnabled,
      target: current.target,
      override: this.overrides.get(kibana.id),
    });
    if (declaredKeys !== undefined && state.forcedEditable && !kibana.editable) {
      this.warn(
        `Hotkey "${kibana.id}" became a character-key shortcut, so it must stay editable (WCAG 2.1.4).`
      );
    }
    this.warnIfIgnored(kibana.id, state.ignoredOverride);

    const keys = state.overrideKeys ?? declared;
    const needsNewRegistration =
      !areHotkeysEqual(current.hotkey, keys, platform) ||
      !areHotkeysEqual(kibana.declaredKeys, declared, platform) ||
      kibana.editable !== state.editable;

    if (needsNewRegistration) {
      // Registered before the old one is removed, so the hotkey keeps working if the new keys are
      // invalid. When the bound keys stay the same they are known to be valid, and registering them
      // twice would be reported as a conflict.
      const sameBoundKeys = areHotkeysEqual(current.hotkey, keys, platform);
      if (!sameBoundKeys) {
        this.warnAboutConflicts(manager, {
          id: kibana.id,
          keys,
          area: getHotkeyArea(kibana),
          target: current.target,
          replacing: current.id,
        });
      }
      if (sameBoundKeys) {
        entry.handle.unregister();
      }
      const next = manager.register(keys, current.callback, {
        ...current.options,
        enabled: state.enabled,
        target: current.target,
        meta: {
          ...current.options.meta,
          kibana: { ...kibana, declaredKeys: declared, editable: state.editable },
          kibanaUserDisabled: state.userDisabled,
        },
      });
      if (next.isActive) {
        if (!sameBoundKeys) {
          entry.handle.unregister();
        }
        entry.handle = next;
        return;
      }
      this.warn(`Hotkey "${kibana.id}" kept its keys: the new keys are not valid.`);
    }

    if (
      current.options.enabled !== state.enabled ||
      (current.options.meta?.kibanaUserDisabled === true) !== state.userDisabled
    ) {
      entry.handle.setOptions({
        enabled: state.enabled,
        meta: { ...current.options.meta, kibanaUserDisabled: state.userDisabled },
      });
    }
  }
}
