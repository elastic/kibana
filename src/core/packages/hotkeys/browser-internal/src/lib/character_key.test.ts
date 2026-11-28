/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RegisterableHotkey } from '@tanstack/hotkeys';
import { isCharacterKeyHotkey, isPageWideTarget } from './character_key';

describe('isCharacterKeyHotkey', () => {
  it.each<[string, RegisterableHotkey]>([
    ['a letter', 'G'],
    ['a digit', '1'],
    ['punctuation', '/'],
    ['a shifted symbol', 'Shift+?'],
    ['a shifted letter', 'Shift+G'],
    ['a raw chord object', { key: '/', shift: true }],
    ['a sequence of characters', ['G', 'D']],
    ['a physical letter key', '[KeyS]'],
  ])('is true for %s', (_, hotkey) => {
    expect(isCharacterKeyHotkey(hotkey)).toBe(true);
  });

  it.each<[string, RegisterableHotkey]>([
    ['Mod chords', 'Mod+K'],
    ['Control chords', 'Control+K'],
    ['Alt chords', 'Alt+G'],
    ['Escape', 'Escape'],
    ['Enter', 'Enter'],
    ['function keys', 'F1'],
    ['arrow keys', 'ArrowDown'],
    ['a sequence with a modified step', ['G', 'Mod+D']],
    ['an empty sequence', []],
  ])('is false for %s', (_, hotkey) => {
    expect(isCharacterKeyHotkey(hotkey)).toBe(false);
  });
});

describe('isPageWideTarget', () => {
  it('is true for document and window', () => {
    expect(isPageWideTarget(document)).toBe(true);
    expect(isPageWideTarget(window)).toBe(true);
  });

  it('is false for an element', () => {
    expect(isPageWideTarget(document.createElement('div'))).toBe(false);
  });
});
