/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  checkFormValueBounds,
  FORM_VALUE_MAX_DEPTH,
  FORM_VALUE_MAX_ITEMS,
  FORM_VALUE_MAX_STRING_LENGTH,
} from './form_value_bounds';

/** A value nested `levels` deep in arrays, with the field itself as level 1. */
const nested = (levels: number): unknown =>
  Array.from({ length: levels - 1 }).reduce<unknown>((value) => [value], 'leaf');

const longString = 'x'.repeat(FORM_VALUE_MAX_STRING_LENGTH + 1);

describe('checkFormValueBounds', () => {
  it('accepts values at every limit', () => {
    expect(
      checkFormValueBounds({
        text: 'x'.repeat(FORM_VALUE_MAX_STRING_LENGTH),
        list: Array.from({ length: FORM_VALUE_MAX_ITEMS }, () => 1),
        deep: nested(FORM_VALUE_MAX_DEPTH),
        flags: [true, null, 3],
      })
    ).toStrictEqual([]);
  });

  it.each([
    ['a long string', longString, 'too long'],
    ['a long string in a list', ['ok', longString], 'too long'],
    ['a long object key', { [longString]: 1 }, 'too long'],
    ['a value nested too deep', nested(FORM_VALUE_MAX_DEPTH + 1), 'nested levels'],
    ['an object nested too deep', JSON.parse(`${'{"a":'.repeat(9)}1${'}'.repeat(9)}`), 'nested'],
    ['a long list', Array.from({ length: FORM_VALUE_MAX_ITEMS + 1 }, () => 1), 'too many items'],
    [
      'an object with too many keys',
      Object.fromEntries(Array.from({ length: FORM_VALUE_MAX_ITEMS + 1 }, (_, i) => [`k${i}`, i])),
      'too many items',
    ],
  ])('reports %s on its field', (_name, value, message) => {
    expect(checkFormValueBounds({ ok: 'fine', field: value })).toStrictEqual([
      { path: ['field'], message: expect.stringContaining(message) },
    ]);
  });

  it('reports too many fields once, for the form', () => {
    const values = Object.fromEntries(
      Array.from({ length: FORM_VALUE_MAX_ITEMS + 1 }, (_, i) => [`f${i}`, longString])
    );

    expect(checkFormValueBounds(values)).toStrictEqual([
      { path: [], message: expect.stringContaining('too many items') },
    ]);
  });

  it('does not overflow the stack on a deeply nested body', () => {
    expect(checkFormValueBounds({ field: nested(100_000) })).toHaveLength(1);
  });
});
