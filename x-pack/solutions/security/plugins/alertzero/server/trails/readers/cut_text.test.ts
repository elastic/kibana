/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CUT_MARKER, cutText } from './cut_text';

describe('cutText', () => {
  it('leaves a text shorter than the cap whole', () => {
    expect(cutText('short', 10)).toBe('short');
  });

  it('leaves a text of exactly the cap whole, with no marker', () => {
    expect(cutText('x'.repeat(120), 120)).toBe('x'.repeat(120));
  });

  it('cuts a text one character over the cap to the cap, ending in the marker', () => {
    const cut = cutText('x'.repeat(121), 120);

    expect(cut).toBe(`${'x'.repeat(119)}${CUT_MARKER}`);
    expect(cut).toHaveLength(120);
  });

  it('cuts a very long text to the cap with a single marker', () => {
    const cut = cutText('abc'.repeat(10_000), 120);

    expect(cut).toHaveLength(120);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.match(/…/g)).toHaveLength(1);
    expect(cut.slice(0, 119)).toBe('abc'.repeat(10_000).slice(0, 119));
  });

  it('uses a single ellipsis character as the marker', () => {
    expect(CUT_MARKER).toBe('…');
  });

  it('does not leave half of a character that takes two units at the cut', () => {
    // 118 units, then an emoji (a surrogate pair) whose first half would be the last kept unit.
    const cut = cutText(`${'x'.repeat(118)}😀tail`, 120);

    expect(cut).toBe(`${'x'.repeat(118)}…`);
    expect(cut).not.toMatch(/[\uD800-\uDBFF]…/);
  });

  it('keeps a whole character that ends exactly before the cut', () => {
    const cut = cutText(`${'x'.repeat(117)}😀tail`, 120);

    expect(cut).toBe(`${'x'.repeat(117)}😀…`);
  });

  it('treats an empty text as it is', () => {
    expect(cutText('', 120)).toBe('');
  });
});
