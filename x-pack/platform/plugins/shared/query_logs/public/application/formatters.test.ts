/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatBytes, formatJson, formatNanoseconds, formatQueryType } from './formatters';

describe('formatQueryType', () => {
  it.each([
    ['dsl', 'DSL'],
    ['esql', 'ES|QL'],
    ['promql', 'PromQL'],
    [undefined, 'Not available'],
  ])('formats %s', (value, expected) => {
    expect(formatQueryType(value)).toBe(expected);
  });
});

describe('formatJson', () => {
  it('pretty-prints JSON', () => {
    expect(formatJson('{"size":10,"boost":1.0}')).toBe('{\n  "size": 10,\n  "boost": 1\n}');
  });

  it.each([
    '{"id":9007199254740993}',
    '{"ids":[-9007199254740993]}',
    'FROM logs | LIMIT 1',
    '{"a":',
  ])('keeps the original text of %s', (value) => {
    expect(formatJson(value)).toBe(value);
  });

  it('formats JSON with long digits inside a string', () => {
    expect(formatJson('{"id":"9007199254740993"}')).toBe('{\n  "id": "9007199254740993"\n}');
  });
});

describe('formatNanoseconds', () => {
  it.each([
    [0, '0 ms'],
    [499, '< 0.001 ms'],
    [500, '0.001 ms'],
    [1_500_000, '1.5 ms'],
  ])('formats %d', (value, expected) => {
    expect(formatNanoseconds(value)).toBe(expected);
  });
});

describe('formatBytes', () => {
  it.each([
    [0, '0 byte'],
    [1023, '1,023 byte'],
    [1024, '1 kB'],
    [1.5 * 1024 ** 2, '1.5 MB'],
    [2048 * 1024 ** 3, '2,048 GB'],
  ])('formats %d', (value, expected) => {
    expect(formatBytes(value)).toBe(expected);
  });
});
