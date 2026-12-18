/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Observable, combineLatest, distinctUntilChanged, map, shareReplay } from 'rxjs';
import {
  normalizeHotkey,
  type HotkeyManager,
  type HotkeyRegistration as ManagerRegistration,
} from '@tanstack/hotkeys';
import type {
  HotkeyRegistration,
  NativeHotkeyRegistration,
  ThirdPartyHotkeyRegistration,
} from '@kbn/core-hotkeys-browser';
import { isCharacterKeyHotkey, isPageWideTarget } from './character_key';

/** Projects one registration of the manager, or `undefined` when Kibana did not make it. */
const projectRegistration = (
  registration: ManagerRegistration
): NativeHotkeyRegistration | undefined => {
  const meta = registration.options.meta;
  const kibana = meta?.kibana;
  if (!kibana) {
    return undefined;
  }

  const enabled = registration.options.enabled !== false;
  const { platform } = registration.options;
  return {
    kind: 'native',
    id: kibana.id,
    // Both go through the same normalization so they can be compared: `Control+K` and `Mod+K` are
    // the same shortcut where `Mod` is `Control`.
    keys: normalizeHotkey(registration.hotkey, platform),
    defaultKeys: normalizeHotkey(kibana.declaredKeys, platform),
    label: meta?.name ?? kibana.id,
    description: meta?.description,
    scope: kibana.scope,
    appId: kibana.appId,
    featureId: kibana.featureId,
    group: meta?.group,
    enabled,
    userDisabled: meta?.kibanaUserDisabled === true,
    editable: kibana.editable,
    characterKey:
      isCharacterKeyHotkey(registration.hotkey) && isPageWideTarget(registration.target),
  };
};

/**
 * Projects every Kibana registration in the manager. If an id appears twice, which happens briefly
 * while a hotkey is rebound, the one registered last wins.
 */
export const projectRegistrations = (
  registrations: ReadonlyMap<string, ManagerRegistration>
): NativeHotkeyRegistration[] => {
  const byId = new Map<string, NativeHotkeyRegistration>();
  for (const registration of registrations.values()) {
    const projected = projectRegistration(registration);
    if (projected) {
      // Delete first so a replacement also takes the later position.
      byId.delete(projected.id);
      byId.set(projected.id, projected);
    }
  }
  return Array.from(byId.values());
};

const sameKeys = (a: HotkeyRegistration['keys'], b: HotkeyRegistration['keys']): boolean =>
  typeof a === 'string' || typeof b === 'string'
    ? a === b
    : a.length === b.length && a.every((step, index) => step === b[index]);

const sameRegistration = (a: HotkeyRegistration, b: HotkeyRegistration): boolean => {
  const sameDescription =
    a.id === b.id &&
    sameKeys(a.keys, b.keys) &&
    a.label === b.label &&
    a.description === b.description &&
    a.scope === b.scope &&
    a.appId === b.appId &&
    a.featureId === b.featureId &&
    a.group === b.group &&
    a.enabled === b.enabled;
  if (a.kind === 'native' && b.kind === 'native') {
    return (
      sameDescription &&
      sameKeys(a.defaultKeys, b.defaultKeys) &&
      a.userDisabled === b.userDisabled &&
      a.editable === b.editable &&
      a.characterKey === b.characterKey
    );
  }
  return a.kind === b.kind && sameDescription;
};

const sameRegistrations = (
  a: ReadonlyArray<HotkeyRegistration>,
  b: ReadonlyArray<HotkeyRegistration>
): boolean => a.length === b.length && a.every((item, index) => sameRegistration(item, b[index]));

/**
 * The hotkeys Kibana listens for, projected from the manager's store.
 *
 * The manager notifies its store every time a hotkey fires, not just when something is registered,
 * so this emits on every fire. Deduplicate the result.
 */
const createNativeRegistrations$ = (
  manager: Pick<HotkeyManager, 'registrations'>
): Observable<ReadonlyArray<NativeHotkeyRegistration>> =>
  new Observable((subscriber) => {
    const emit = () => subscriber.next(projectRegistrations(manager.registrations.state));
    emit();
    const subscription = manager.registrations.subscribe(emit);
    return () => subscription.unsubscribe();
  });

/**
 * Every registered hotkey, `native` ones first, as an observable that always replays the latest
 * value. Emissions are deduplicated: subscribers only hear about changes that affect the projection.
 */
export const createRegistrations$ = (
  manager: Pick<HotkeyManager, 'registrations'>,
  thirdParty$: Observable<ReadonlyArray<ThirdPartyHotkeyRegistration>>
): Observable<ReadonlyArray<HotkeyRegistration>> =>
  combineLatest([createNativeRegistrations$(manager), thirdParty$]).pipe(
    map(([native, thirdParty]): ReadonlyArray<HotkeyRegistration> => [...native, ...thirdParty]),
    distinctUntilChanged(sameRegistrations),
    shareReplay({ bufferSize: 1, refCount: true })
  );
