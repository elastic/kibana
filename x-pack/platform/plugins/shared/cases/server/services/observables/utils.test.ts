/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_OBSERVABLE_VALUE_LENGTH } from '../../../common/constants';
import { attributes } from './test_utils';
import {
  buildIncludesIgnoringCase,
  buildSort,
  caseFieldKeysQuery,
  compareSortValues,
  getSortFields,
  getSortValues,
  getTotal,
  groupValuesByTypeKey,
  isSortValues,
  toObservable,
  valueContainsQuery,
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

describe('buildIncludesIgnoringCase', () => {
  it.each([
    ['host-a', 'HOST-', true],
    ['HOST-A', 'host-', true],
    ['host-a', 'host-ab', false],
    ['host-a', 'hosx', false],
    // The search matches anywhere in the value, not only at its start.
    ['svc-71.abcorp-cdn.net', 'abcorp-cdn', true],
    ['svc-71.abcorp-cdn.net', 'ABCORP-CDN.NET', true],
    ['svc-71.abcorp-cdn.net', '.net', true],
    ['svc-71.abcorp-cdn.net', 'cdn.org', false],
    ['10.0.0.8', '0.0.8', true],
    ['10.0.0.8', '10.0.0.8', true],
    ['10.0.0.8', '10.0.0.80', false],
    ['10.0.0.8', '', true],
    ['', 'a', false],
    // A partial match before the real one does not stop the search.
    ['aab', 'ab', true],
    // Each search character matches itself or its other case, as a case-insensitive query folds it.
    ['ÉCLAIR', 'é', true],
    ['éclat', 'É', true],
    ['un ÉCLAIR', 'éc', true],
    // Σ, σ and the final ς all match one another, as Elasticsearch folds them.
    ['ΟΔΟΣΑ', 'ΟΔΟΣ', true],
    ['οδοσβ', 'ΟΔΟΣ', true],
    ['ΟΔΟΣΑ', 'οδος', true],
    ['ΑΟΔΟΣ', 'οδος', true],
    ['οδοσβ', 'οδος', true],
    ['ΣΊΣΥΦΟΣ', 'ς', true],
    // A character matches its whole case-folding class, not only its lowercase and uppercase.
    ['Ǆemal', 'ǅ', true],
    ['ǅemal', 'ǆ', true],
    ['\u212Aelvin', 'k', true],
    ['Kelvin', '\u212A', true],
    // Lowercasing the value would turn İ into "i̇" and match a search for i.
    ['İzmir', 'iz', false],
    ['istanbul', 'İ', true],
    ['to istanbul', 'İST', true],
    // İ and ı also match their Java lowercase i and uppercase I, but not the other way round.
    ['ISTANBUL', 'İ', false],
    ['ÉCLAIR', 'ı', true],
    ['ılık', 'I', false],
    ['ılık', 'i', false],
    // ß and ẞ fold together; ß never matches "ss".
    ['SSX', 'ß', false],
    ['straße', 'STRAß', true],
    ['die straße', 'aße', true],
    ['ẞTRASSE', 'ß', true],
    ['straße', 'ẞ', true],
    // Regular expression characters in the search match only themselves.
    ['C:\\a*b?.exe', 'a*b?.', true],
    ['host-a', 'h.st', false],
    ['f(x) [y]', '(x) [y]', true],
    ['a|b', 'a|c', false],
    ['^start$', '^start$', true],
  ])('%j contains %j: %s', (value, search, expected) => {
    expect(buildIncludesIgnoringCase(search)(value)).toBe(expected);
  });

  it('gives the same answer each time one test is reused', () => {
    const includesHost = buildIncludesIgnoringCase('HOST');

    expect(['host-a', 'host-a', 'x', 'Host-b'].map((value) => includesHost(value))).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });
});

describe('valueContainsQuery', () => {
  it('matches the escaped search anywhere in the value, ignoring case', () => {
    expect(valueContainsQuery('cases-observables.value.wildcard', 'C:\\a*b?')).toEqual({
      wildcard: {
        'cases-observables.value.wildcard': { value: '*C:\\\\a\\*b\\?*', case_insensitive: true },
      },
    });
  });

  it('builds a pattern for a search as long as the longest value', () => {
    const search = 'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH);

    expect(valueContainsQuery('cases-observables.value', search)).toEqual({
      wildcard: { 'cases-observables.value': { value: `*${search}*`, case_insensitive: true } },
    });
  });

  it('matches nothing, without a pattern, for a search longer than any value', () => {
    expect(
      valueContainsQuery('cases-observables.value', 'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1))
    ).toEqual({ match_none: {} });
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
