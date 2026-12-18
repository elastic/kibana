/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  isHotkeySequence,
  parseHotkey,
  type ParsedHotkeyChord,
  type RegisterableHotkey,
  type Target,
} from '@tanstack/hotkeys';

/** Physical key codes that type a letter, digit or punctuation character. */
const CHARACTER_CODE =
  /^(Key[A-Z]|Digit\d|Numpad\d|Backquote|Backslash|Bracket(Left|Right)|Comma|Equal|Minus|Period|Quote|Semicolon|Slash)$/;

const isCharacterStep = (step: ParsedHotkeyChord): boolean => {
  // `Shift` is deliberately not checked: Shift plus a character still types a character.
  if (step.ctrl || step.alt || step.meta) {
    return false;
  }
  return step.code !== undefined ? CHARACTER_CODE.test(step.code) : step.key.length === 1;
};

/**
 * Whether a shortcut is made only of character keys (letters, digits, punctuation or symbols),
 * which WCAG 2.1.4 (Character Key Shortcuts) applies to. A sequence qualifies only when every step
 * does, because a step with `Mod`, `Alt` or `Control` is not typed by accident.
 *
 * Returns `false` for hotkeys that cannot be parsed.
 *
 * @internal
 */
export const isCharacterKeyHotkey = (hotkey: RegisterableHotkey): boolean => {
  try {
    const parsed = isHotkeySequence(hotkey) ? parseHotkey(hotkey) : [parseHotkey(hotkey)];
    return parsed.length > 0 && parsed.every(isCharacterStep);
  } catch {
    return false;
  }
};

/**
 * Whether a listener on `target` hears key presses from the whole page, as opposed to only while
 * focus is inside one element.
 *
 * @internal
 */
export const isPageWideTarget = (target: Target): boolean =>
  (target as Partial<Node>).nodeType !== 1; // Node.ELEMENT_NODE; `document` and `window` are not elements
