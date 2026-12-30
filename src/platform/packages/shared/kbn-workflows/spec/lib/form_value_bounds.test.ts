/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  checkFormStringLengths,
  checkFormValueStructure,
  FORM_VALUE_MAX_DEPTH,
  FORM_VALUE_MAX_ITEMS,
  FORM_VALUE_MAX_STRING_LENGTH,
} from './form_value_bounds';

/** A value nested `levels` deep in arrays, with the field itself as level 1. */
const nested = (levels: number): unknown =>
  Array.from({ length: levels - 1 }).reduce<unknown>((value) => [value], 'leaf');

const longString = 'x'.repeat(FORM_VALUE_MAX_STRING_LENGTH + 1);

describe('checkFormValueStructure', () => {
  it('accepts values at every limit', () => {
    expect(
      checkFormValueStructure({
        list: Array.from({ length: FORM_VALUE_MAX_ITEMS }, () => 1),
        deep: nested(FORM_VALUE_MAX_DEPTH),
        flags: [true, null, 3],
      })
    ).toStrictEqual([]);
  });

  it.each([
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
    expect(checkFormValueStructure({ ok: 'fine', field: value })).toStrictEqual([
      { path: ['field'], message: expect.stringContaining(message) },
    ]);
  });

  it('does not overflow the stack on a deeply nested value', () => {
    expect(checkFormValueStructure({ field: nested(100_000) })).toHaveLength(1);
  });
});

describe('checkFormStringLengths', () => {
  const schema = {
    properties: {
      plain: { type: 'string' },
      logs: { type: 'string', maxLength: 20_000 },
      code: { type: 'string', maxLength: 5 },
      lines: { type: 'array', items: { type: 'string', maxLength: 20_000 } },
      report: {
        type: 'object',
        properties: { trace: { type: 'string', maxLength: 20_000 }, note: { type: 'string' } },
      },
      labels: { type: 'object', additionalProperties: { type: 'string', maxLength: 20_000 } },
      dump: { $ref: '#/definitions/dump' },
      either: { anyOf: [{ type: 'string', maxLength: 20_000 }, { type: 'number' }] },
    },
    definitions: { dump: { type: 'string', maxLength: 20_000 } },
  };
  const text = 'x'.repeat(15_000);
  const defaultLimit = 'This value is too long. The limit is 10,000 characters.';

  it('accepts a string at the default limit', () => {
    expect(
      checkFormStringLengths(schema, { plain: 'x'.repeat(FORM_VALUE_MAX_STRING_LENGTH) })
    ).toStrictEqual([]);
  });

  it.each([
    ['a field', { plain: longString }, 'plain'],
    ['a list item', { lines: ['ok', 'x'.repeat(20_001)] }, 'lines'],
    ['a nested field without a maxLength', { report: { note: text } }, 'report'],
    ['a field under anyOf', { either: text }, 'either'],
  ])('reports a long string in %s', (_name, values, field) => {
    expect(checkFormStringLengths(schema, values)).toStrictEqual([
      { path: [field], message: expect.stringContaining('too long') },
    ]);
  });

  it('accepts a string over the default where a maxLength allows it', () => {
    expect(
      checkFormStringLengths(schema, {
        logs: text,
        lines: [text],
        report: { trace: text },
        labels: { any: text },
        dump: text,
      })
    ).toStrictEqual([]);
  });

  it('names the limit of the field', () => {
    expect(checkFormStringLengths(schema, { logs: 'x'.repeat(20_001) })).toStrictEqual([
      { path: ['logs'], message: 'This value is too long. The limit is 20,000 characters.' },
    ]);
    expect(checkFormStringLengths(schema, { plain: longString })).toStrictEqual([
      { path: ['plain'], message: defaultLimit },
    ]);
  });

  it('leaves a maxLength under the default to the schema check', () => {
    expect(checkFormStringLengths(schema, { code: 'too long for the code' })).toStrictEqual([]);
  });

  it('skips a field that the schema does not declare', () => {
    expect(checkFormStringLengths(schema, { other: longString })).toStrictEqual([]);
  });
});
