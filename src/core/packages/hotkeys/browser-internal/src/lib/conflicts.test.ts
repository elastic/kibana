/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { areasOverlap, getHotkeyArea, keysConflict } from './conflicts';

describe('getHotkeyArea', () => {
  it.each([
    ['a global hotkey', { scope: 'global' as const }, 'any'],
    ['a global hotkey that names an app', { scope: 'global' as const, appId: 'discover' }, 'any'],
    ['a context hotkey with no app', { scope: 'context' as const }, 'any'],
    ['an app hotkey with no app', { scope: 'app' as const }, 'any'],
    ['an app hotkey', { scope: 'app' as const, appId: 'discover' }, { appId: 'discover' }],
    [
      'a context hotkey for an app',
      { scope: 'context' as const, appId: 'lens' },
      { appId: 'lens' },
    ],
  ])('maps %s', (_, hotkey, area) => {
    expect(getHotkeyArea(hotkey)).toEqual(area);
  });
});

describe('areasOverlap', () => {
  it('overlaps with everything when not tied to an app', () => {
    expect(areasOverlap('any', 'any')).toBe(true);
    expect(areasOverlap('any', { appId: 'discover' })).toBe(true);
    expect(areasOverlap({ appId: 'discover' }, 'any')).toBe(true);
  });

  it('overlaps only within the same app otherwise', () => {
    expect(areasOverlap({ appId: 'discover' }, { appId: 'discover' })).toBe(true);
    expect(areasOverlap({ appId: 'discover' }, { appId: 'lens' })).toBe(false);
  });
});

describe('keysConflict', () => {
  it.each([
    ['the same chord', 'Mod+K', 'Mod+K'],
    ['the same sequence', ['G', 'D'], ['G', 'D']],
    ['a chord that starts a sequence', 'G', ['G', 'D']],
    ['a sequence that starts with a chord', ['G', 'D'], 'G'],
    ['a sequence that starts another', ['G'], ['G', 'D', 'H']],
  ])('is true for %s', (_, a, b) => {
    expect(keysConflict(a as never, b as never)).toBe(true);
  });

  it.each([
    ['different chords', 'Mod+K', 'Mod+J'],
    ['a chord and a sequence that starts with another', 'D', ['G', 'D']],
    ['sequences that diverge', ['G', 'D'], ['G', 'H']],
    ['a modified chord and a bare one', 'Mod+G', 'G'],
  ])('is false for %s', (_, a, b) => {
    expect(keysConflict(a as never, b as never)).toBe(false);
  });
});
