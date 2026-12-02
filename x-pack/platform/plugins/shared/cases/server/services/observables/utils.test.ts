/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attributes } from './test_utils';
import {
  buildCaseFieldKeyCountAggregations,
  buildSort,
  caseFieldKeysQuery,
  compareSortValues,
  getSortFields,
  getSortValues,
  getTotal,
  groupValuesByTypeKey,
  isSortValues,
  observableKey,
  readCaseFieldKeyCounts,
  startsWithIgnoringCase,
  toObservable,
} from './utils';

describe('getTotal', () => {
  it.each([
    { form: 'a hits total object', total: { value: 7, relation: 'eq' }, expected: 7 },
    { form: 'a number', total: 7, expected: 7 },
    { form: 'a missing total', total: undefined, expected: 0 },
  ] as const)('reads $form', ({ total, expected }) => {
    expect(getTotal(total)).toBe(expected);
  });
});

describe('toObservable', () => {
  it('maps the stored attributes to an observable', () => {
    expect(
      toObservable({
        id: 'observable-1',
        attributes: attributes({
          description: 'Seen in a phishing email',
          updated_at: '2026-11-07T10:00:00.000Z',
        }),
      })
    ).toEqual({
      id: 'observable-1',
      typeKey: 'observable-type-ipv4',
      value: '10.0.0.8',
      description: 'Seen in a phishing email',
      createdAt: '2026-11-06T09:30:00.000Z',
      updatedAt: '2026-11-07T10:00:00.000Z',
    });
  });

  it('returns null for a description and update time the object does not store', () => {
    const { description, updatedAt } = toObservable({
      id: 'observable-1',
      attributes: attributes({ description: undefined, updated_at: undefined }),
    });

    expect(description).toBeNull();
    expect(updatedAt).toBeNull();
  });
});

describe('getSortFields', () => {
  it.each([
    ['createdAt', ['createdAt', 'typeKey', 'value']],
    ['value', ['value', 'typeKey', 'createdAt']],
    ['typeKey', ['typeKey', 'value', 'createdAt']],
  ] as const)('lists %s and its tie-breakers', (sortField, fields) => {
    expect(getSortFields(sortField)).toEqual(fields);
  });
});

describe('buildSort', () => {
  it('sorts the requested field in the requested order, the tie-breakers ascending and missing values last', () => {
    expect(buildSort('value', 'desc')).toEqual([
      { 'cases-observables.value': { order: 'desc', missing: '_last' } },
      { 'cases-observables.type_key': { order: 'asc', missing: '_last' } },
      { 'cases-observables.created_at': { order: 'asc', missing: '_last' } },
    ]);
  });
});

describe('getSortValues', () => {
  const observable = {
    createdAt: '2026-11-06T09:30:00.000Z',
    typeKey: 'observable-type-ipv4',
    value: '10.0.0.8',
  };

  it('returns the created time in epoch milliseconds and keywords as strings, in sort order', () => {
    expect(getSortValues(observable, 'value')).toEqual([
      '10.0.0.8',
      'observable-type-ipv4',
      Date.parse('2026-11-06T09:30:00.000Z'),
    ]);
  });

  it('counts a created time that does not parse as the epoch', () => {
    expect(getSortValues({ ...observable, createdAt: 'not a date' }, 'createdAt')[0]).toBe(0);
  });
});

describe('isSortValues', () => {
  it.each([
    { values: [1, 'ipv4', '10.0.0.8'], valid: true },
    { values: [1, 'ipv4', null], valid: true },
    { values: ['2026-11-06T09:30:00.000Z', 'ipv4', '10.0.0.8'], valid: false },
    { values: [null, 'ipv4', '10.0.0.8'], valid: false },
    { values: [Number.NaN, 'ipv4', '10.0.0.8'], valid: false },
    { values: [1, 'ipv4'], valid: false },
    { values: [1, 'ipv4', 3], valid: false },
    { values: 'not an array', valid: false },
  ])('returns $valid for $values sorted by created time', ({ values, valid }) => {
    expect(isSortValues(values, 'createdAt')).toBe(valid);
  });
});

describe('compareSortValues', () => {
  it('orders the first value in the requested order and the tie-breakers ascending', () => {
    expect(compareSortValues(['a', 'x', 2], ['b', 'x', 1], 'asc')).toBeLessThan(0);
    expect(compareSortValues(['a', 'x', 2], ['b', 'x', 1], 'desc')).toBeGreaterThan(0);
    expect(compareSortValues(['a', 'x', 1], ['a', 'x', 2], 'desc')).toBeLessThan(0);
    expect(compareSortValues(['a', 'x', 1], ['a', 'y', 0], 'desc')).toBeLessThan(0);
  });

  it('returns 0 for equal values', () => {
    expect(compareSortValues([1, 'x', 'a'], [1, 'x', 'a'], 'asc')).toBe(0);
  });

  it('orders numbers by value, not by their digits', () => {
    expect(compareSortValues([9, 'x', 'a'], [10, 'x', 'a'], 'asc')).toBeLessThan(0);
  });

  it.each(['asc', 'desc'] as const)(
    'puts a missing value last when sorting %s, as Elasticsearch does',
    (sortOrder) => {
      expect(compareSortValues([null, 'x', 1], ['a', 'x', 1], sortOrder)).toBeGreaterThan(0);
      expect(compareSortValues(['a', 'x', 1], [null, 'x', 1], sortOrder)).toBeLessThan(0);
      expect(compareSortValues(['a', null, 1], ['a', 'x', 1], sortOrder)).toBeGreaterThan(0);
    }
  );

  it('compares keywords by their UTF-8 bytes', () => {
    // Uppercase sorts before lowercase, and lowercase before any non-ASCII character.
    expect(compareSortValues(['Z', 'x', 1], ['a', 'x', 1], 'asc')).toBeLessThan(0);
    expect(compareSortValues(['z', 'x', 1], ['é', 'x', 1], 'asc')).toBeLessThan(0);
    // UTF-16 code units put U+FFFD after an astral character's surrogates; UTF-8 bytes do not.
    expect(compareSortValues(['\uFFFD', 'x', 1], ['😀', 'x', 1], 'asc')).toBeLessThan(0);
  });
});

describe('startsWithIgnoringCase', () => {
  it.each([
    ['host-a', 'HOST-', true],
    ['HOST-A', 'host-', true],
    ['host-a', 'host-ab', false],
    ['host-a', 'hosx', false],
    // Each search character matches itself or its other case, as a case-insensitive query folds it.
    ['ÉCLAIR', 'é', true],
    ['éclat', 'É', true],
    // A trailing Σ in the search stays Σ here; lowercasing the whole search would make it a final ς.
    ['ΟΔΟΣΑ', 'ΟΔΟΣ', true],
    ['οδοσβ', 'ΟΔΟΣ', true],
    ['ΟΔΟΣΑ', 'οδος', true],
    // Lowercasing the value would turn İ into "i̇" and match a search for i.
    ['İzmir', 'i', false],
    ['istanbul', 'İ', true],
    // ß has no one-character uppercase, so it matches only itself.
    ['SSX', 'ß', false],
    ['straße', 'STRAß', true],
  ])('%j starts with %j: %s', (value, prefix, expected) => {
    expect(startsWithIgnoringCase(value, prefix)).toBe(expected);
  });
});

describe('observableKey', () => {
  it('keeps type keys and values apart however they are written', () => {
    expect(observableKey({ typeKey: 'a-b', value: 'c' })).not.toBe(
      observableKey({ typeKey: 'a', value: 'b-c' })
    );
    expect(observableKey({ typeKey: 'a,b', value: 'c' })).not.toBe(
      observableKey({ typeKey: 'a', value: 'b,c' })
    );
  });
});

describe('groupValuesByTypeKey', () => {
  it('groups the values by type key in first-seen order, without repeats', () => {
    expect(
      groupValuesByTypeKey([
        { typeKey: 'ipv4', value: '10.0.0.8' },
        { typeKey: 'hostname', value: 'host-1' },
        { typeKey: 'ipv4', value: '10.0.0.9' },
        { typeKey: 'ipv4', value: '10.0.0.8' },
      ])
    ).toEqual(
      new Map([
        ['ipv4', ['10.0.0.8', '10.0.0.9']],
        ['hostname', ['host-1']],
      ])
    );
  });
});

describe('caseFieldKeysQuery', () => {
  it("matches the keys inside the case's nested observables field, one clause per type key", () => {
    expect(
      caseFieldKeysQuery([
        { typeKey: 'ipv4', value: '10.0.0.8' },
        { typeKey: 'ipv4', value: '10.0.0.9' },
      ])
    ).toEqual({
      nested: {
        path: 'cases.observables',
        query: {
          bool: {
            should: [
              {
                bool: {
                  filter: [
                    { term: { 'cases.observables.typeKey': 'ipv4' } },
                    { terms: { 'cases.observables.value': ['10.0.0.8', '10.0.0.9'] } },
                  ],
                },
              },
            ],
            minimum_should_match: 1,
          },
        },
      },
    });
  });
});

describe('case field key counts', () => {
  const keys = [
    { typeKey: 'hostname', value: 'host-1' },
    { typeKey: 'ipv4', value: '10.0.0.8' },
    { typeKey: 'ipv4', value: '10.0.0.9' },
  ];

  it('counts the cases holding each value inside the nested field', () => {
    expect(buildCaseFieldKeyCountAggregations(keys)).toEqual({
      observables: {
        nested: { path: 'cases.observables' },
        aggs: {
          type0: {
            filter: { term: { 'cases.observables.typeKey': 'hostname' } },
            aggs: {
              values: {
                terms: { field: 'cases.observables.value', include: ['host-1'], size: 1 },
                aggs: { cases: { reverse_nested: {} } },
              },
            },
          },
          type1: {
            filter: { term: { 'cases.observables.typeKey': 'ipv4' } },
            aggs: {
              values: {
                terms: {
                  field: 'cases.observables.value',
                  include: ['10.0.0.8', '10.0.0.9'],
                  size: 2,
                },
                aggs: { cases: { reverse_nested: {} } },
              },
            },
          },
        },
      },
    });
  });

  it('reads the case counts in key order, counting a key no case holds as 0', () => {
    expect(
      readCaseFieldKeyCounts(keys, {
        observables: {
          type0: {
            values: { buckets: [{ key: 'host-1', doc_count: 4, cases: { doc_count: 2 } }] },
          },
          type1: {
            values: { buckets: [{ key: '10.0.0.9', doc_count: 1, cases: { doc_count: 1 } }] },
          },
        },
      })
    ).toEqual([2, 0, 1]);
  });

  it('counts nothing without aggregations', () => {
    expect(readCaseFieldKeyCounts(keys, undefined)).toEqual([0, 0, 0]);
  });
});
