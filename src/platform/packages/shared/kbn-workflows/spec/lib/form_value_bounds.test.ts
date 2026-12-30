/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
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
      checkFormValueBounds(undefined, {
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
    expect(checkFormValueBounds(undefined, { ok: 'fine', field: value })).toStrictEqual([
      { path: ['field'], message: expect.stringContaining(message) },
    ]);
  });

  it('does not overflow the stack on a deeply nested value', () => {
    expect(checkFormValueBounds(undefined, { field: nested(100_000) })).toHaveLength(1);
  });

  describe('with a maxLength on the field', () => {
    const schema = {
      properties: {
        logs: { type: 'string', maxLength: 20_000 },
        code: { type: 'string', maxLength: 5 },
        lines: { type: 'array', items: { type: 'string', maxLength: 20_000 } },
        report: {
          type: 'object',
          properties: { trace: { type: 'string', maxLength: 20_000 }, note: { type: 'string' } },
        },
      },
    };
    const text = 'x'.repeat(15_000);

    it('accepts a string over the default, in a field, a list item and a nested field', () => {
      expect(
        checkFormValueBounds(schema, { logs: text, lines: [text], report: { trace: text } })
      ).toStrictEqual([]);
    });

    it('names the limit of the field', () => {
      expect(checkFormValueBounds(schema, { logs: 'x'.repeat(20_001) })).toStrictEqual([
        { path: ['logs'], message: 'This value is too long. The limit is 20,000 characters.' },
      ]);
    });

    it('keeps the default for a field without a maxLength', () => {
      expect(checkFormValueBounds(schema, { report: { note: text } })).toStrictEqual([
        { path: ['report'], message: 'This value is too long. The limit is 10,000 characters.' },
      ]);
    });

    it('leaves a maxLength under the default to the schema check', () => {
      expect(checkFormValueBounds(schema, { code: 'too long for the code' })).toStrictEqual([]);
    });

    it('uses the largest maxLength of a field that two branches declare', () => {
      const branches = {
        properties: { kind: { type: 'string' } },
        if: { properties: { kind: { const: 'crash' } } },
        then: { properties: { details: { type: 'string', maxLength: 30_000 } } },
        else: { properties: { details: { type: 'string', maxLength: 20_000 } } },
      };

      expect(checkFormValueBounds(branches, { details: 'x'.repeat(30_000) })).toStrictEqual([]);
      expect(checkFormValueBounds(branches, { details: 'x'.repeat(30_001) })).toStrictEqual([
        { path: ['details'], message: expect.stringContaining('30,000') },
      ]);
    });
  });
});
