/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import type { HotkeyHandler } from "@kbn/core-hotkeys-browser/src/types";
import { type RegisterableHotkey, type Target, type HotkeyCallback, type Hotkey, normalizeHotkey, validateHotkey } from '@tanstack/hotkeys';
import { isCharacterKeyHotkey, isPageWideTarget } from "./lib/character_key";
import type { HotkeyOverride } from "./overrides";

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


const toCallback =
  (handler: HotkeyHandler): HotkeyCallback =>
  (event) =>
    handler(event);


/** The keys as shown to users, or `undefined` if they are not valid. */
const toDisplayKeys = (keys: RegisterableHotkey): Hotkey | undefined => {
    try {
      const normalized = normalizeHotkey(keys);
      return validateHotkey(normalized).valid ? normalized : undefined;
    } catch {
      return undefined;
    }
  };


export { resolveState, toCallback, toDisplayKeys };