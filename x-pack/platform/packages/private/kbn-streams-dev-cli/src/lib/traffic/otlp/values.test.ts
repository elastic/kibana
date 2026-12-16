/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  fromKeyValues,
  fromUnixNano,
  readOtlpRejectedCount,
  toKeyValues,
  toUnixNano,
  withAttributes,
} from './values';

describe('toKeyValues', () => {
  it('types attribute values as OTLP JSON does', () => {
    expect(toKeyValues({ route: '/cart', status: 200, ratio: 0.5, ok: true })).toEqual([
      { key: 'route', value: { stringValue: '/cart' } },
      { key: 'status', value: { intValue: '200' } },
      { key: 'ratio', value: { doubleValue: 0.5 } },
      { key: 'ok', value: { boolValue: true } },
    ]);
  });
});

describe('nested and empty attribute values', () => {
  const attributes = { tags: ['a', 1], session: { id: 'x', mfa: true }, gone: null };

  it('are encoded as arrays, key-value lists and the empty value', () => {
    expect(toKeyValues(attributes)).toEqual([
      {
        key: 'tags',
        value: { arrayValue: { values: [{ stringValue: 'a' }, { intValue: '1' }] } },
      },
      {
        key: 'session',
        value: {
          kvlistValue: {
            values: [
              { key: 'id', value: { stringValue: 'x' } },
              { key: 'mfa', value: { boolValue: true } },
            ],
          },
        },
      },
      { key: 'gone', value: {} },
    ]);
  });

  it('decode to what was encoded', () => {
    expect(fromKeyValues(toKeyValues({ ...attributes, ratio: 0.5 }))).toEqual({
      ...attributes,
      ratio: 0.5,
    });
  });
});

describe('withAttributes', () => {
  it('replaces an attribute of the same key and keeps the rest', () => {
    expect(fromKeyValues(withAttributes(toKeyValues({ a: 1, b: 2 }), { b: 'two', c: 3 }))).toEqual({
      a: 1,
      b: 'two',
      c: 3,
    });
  });
});

describe('fromUnixNano', () => {
  it('reads back the milliseconds of a timestamp', () => {
    expect(fromUnixNano(toUnixNano(1_800_000_000_123.5))).toBe(1_800_000_000_123.5);
  });
});

describe('toUnixNano', () => {
  it('keeps the precision a JavaScript number would lose', () => {
    expect(toUnixNano(1_800_000_000_123.5)).toBe('1800000000123500000');
  });
});

describe('readOtlpRejectedCount', () => {
  it.each([
    ['{"partialSuccess":{}}', 0],
    ['{"partialSuccess":{"rejectedLogRecords":"3"}}', 3],
    ['{"partialSuccess":{"rejectedSpans":2,"errorMessage":"too old"}}', 2],
    ['{"partialSuccess":{"rejectedDataPoints":"7"}}', 7],
    ['', 0],
  ])('reads %s as %d', (body, expected) => {
    expect(readOtlpRejectedCount(body)).toBe(expected);
  });
});
