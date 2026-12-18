/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createContext, useContext, useEffect, useRef } from 'react';
import type { HotkeyHandle, HotkeysStart, NativeHotkeyDefinition } from '@kbn/core-hotkeys-browser';

/**
 * The example passes `core.hotkeys` down through context. The service is a plain object, so there
 * is nothing else to set up.
 */
export const HotkeysContext = createContext<HotkeysStart | undefined>(undefined);

export const useHotkeys = (): HotkeysStart => {
  const hotkeys = useContext(HotkeysContext);
  if (!hotkeys) {
    throw new Error('useHotkeys must be used inside a HotkeysContext provider');
  }
  return hotkeys;
};

/**
 * Registers a hotkey while the component is mounted, and keeps it up to date.
 *
 * - The hotkey is registered in an effect and unregistered in its cleanup, which is what ties a
 *   `context` hotkey to the component that owns it.
 * - Things that can only be chosen at registration (`id`, `scope`, `target`, `ignoreInputs`, ...)
 *   register the hotkey again when they change.
 * - Everything `HotkeyHandle.update` can change (`handler`, `enabled`, `label`, `description`,
 *   `keys`) is passed through it instead, so a fresh closure on every render does not re-register.
 *
 * A real plugin may want its own version of this. It is a few lines, and it is not part of core.
 */
export const useHotkey = (definition: Omit<NativeHotkeyDefinition, 'kind'>): void => {
  const hotkeys = useHotkeys();
  const handleRef = useRef<HotkeyHandle>();
  const latest = useRef(definition);
  latest.current = definition;

  const { id, scope, appId, featureId, group, target, ignoreInputs, preventDefault, editable } =
    definition;

  useEffect(() => {
    const handle = hotkeys.register(latest.current);
    handleRef.current = handle;
    return () => {
      handle.unregister();
      handleRef.current = undefined;
    };
  }, [hotkeys, id, scope, appId, featureId, group, target, ignoreInputs, preventDefault, editable]);

  const { handler, enabled, label, description, keys } = definition;
  // `keys` can be an array, which is a new object on every render.
  const keysKey = JSON.stringify(keys);

  useEffect(() => {
    handleRef.current?.update({ handler, enabled, label, description, keys: latest.current.keys });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handler, enabled, label, description, keysKey]);
};
