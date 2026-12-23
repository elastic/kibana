/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countChangedFields } from './count_changed_fields';

const base = 'name: notify\ntype: slack\nconnector-id: abc\nwith:\n  message: hi\n';

describe('countChangedFields', () => {
  it('is 0 for the same fragment, and for a reformatted or commented one', () => {
    expect(countChangedFields(base, base)).toBe(0);
    expect(
      countChangedFields(
        base,
        'name: "notify"   # comment\ntype: slack\nconnector-id: abc\nwith: { message: hi }\n'
      )
    ).toBe(0);
  });

  it('counts a changed value once, however many keystrokes made it', () => {
    expect(countChangedFields(base, base.replace('hi', 'hello'))).toBe(1);
  });

  it('counts added and removed fields', () => {
    expect(countChangedFields(base, `${base}  channel: general\n`)).toBe(1);
    expect(countChangedFields(base, 'name: notify\ntype: slack\nwith:\n  message: hi\n')).toBe(1);
  });

  it('counts each field of a nested mapping, and a whole list as one', () => {
    const before =
      'name: a\ntype: http\nwith:\n  headers:\n    a: "1"\n    b: "2"\n  tags: [x, y]\n';
    const after =
      'name: a\ntype: http\nwith:\n  headers:\n    a: "9"\n    b: "8"\n  tags: [x, y, z]\n';
    expect(countChangedFields(before, after)).toBe(3);
  });

  it('counts a change in one item of a long list as one field', () => {
    const items = (last: number) =>
      `name: a\ntype: http\nwith:\n  ids: [${[1, 2, 3, 4, 5, 6, 7, 8, 9, last].join(', ')}]\n`;
    expect(countChangedFields(items(10), items(11))).toBe(1);
  });

  it('tells null, NaN and Infinity apart', () => {
    const value = (v: string) => `name: a\ntype: http\nwith:\n  limit: ${v}\n`;
    expect(countChangedFields(value('null'), value('.nan'))).toBe(1);
    expect(countChangedFields(value('.nan'), value('.inf'))).toBe(1);
    expect(countChangedFields(value('.nan'), value('.nan'))).toBe(0);
  });

  it('is 0 when a change is undone', () => {
    expect(countChangedFields(base, base.replace('hi', 'hello').replace('hello', 'hi'))).toBe(0);
  });

  it('is undefined when a fragment cannot be read', () => {
    expect(countChangedFields(base, 'name: [unclosed')).toBeUndefined();
    expect(countChangedFields('name: [unclosed', base)).toBeUndefined();
  });
});
