/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HotkeyRegistration } from '@kbn/core-hotkeys-browser';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

const MAC_SYMBOLS: Record<string, string> = {
  Mod: '⌘',
  Control: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Meta: '⌘',
};

const OTHER_NAMES: Record<string, string> = {
  Mod: 'Ctrl',
  Control: 'Ctrl',
  Alt: 'Alt',
  Shift: 'Shift',
  Meta: 'Win',
};

const formatChord = (chord: string): string => {
  const names = isMac ? MAC_SYMBOLS : OTHER_NAMES;
  return chord
    .split('+')
    .map((part) => names[part] ?? part)
    .join(isMac ? ' ' : '+');
};

/**
 * Turns the keys of a registration, such as `Mod+Shift+H` or `['G', 'H']`, into text for people:
 * `⌘ ⇧ H` on a Mac, `Ctrl+Shift+H` elsewhere, and `G then H` for a sequence.
 *
 * Core does not offer this yet, so the example has its own.
 */
export const formatKeys = (keys: HotkeyRegistration['keys']): string =>
  (typeof keys === 'string' ? [keys] : keys).map(formatChord).join(' then ');
