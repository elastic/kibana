/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Query } from '@elastic/eui';

import { getApiKeysEsQuery } from './api_keys_search_query';

const schema = {
  strict: true,
  fields: { creation: { type: 'date' }, name: { type: 'string' } },
};

const toEsQuery = (text: string) => getApiKeysEsQuery(Query.parse(text, { schema }));

const ms = (date: string) => new Date(date).getTime();
const creation = (range: Record<string, number>) => ({ range: { creation: range } });

const JAN_1 = ms('2024-01-01T00:00:00.000Z');
const JAN_2 = ms('2024-01-02T00:00:00.000Z');
const TIMESTAMP = '2024-01-01T12:34:56.789Z';

describe('getApiKeysEsQuery', () => {
  beforeEach(() => {
    // Wednesday
    jest.useFakeTimers().setSystemTime(new Date('2024-01-17T12:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ["creation:'2024-01-01'", { gte: JAN_1, lt: JAN_2 }],
    ["creation='2024-01-01'", { gte: JAN_1, lt: JAN_2 }],
    ["creation>'2024-01-01'", { gte: JAN_2 }],
    ["creation>='2024-01-01'", { gte: JAN_1 }],
    ["creation<'2024-01-01'", { lt: JAN_1 }],
    ["creation<='2024-01-01'", { lt: JAN_2 }],
  ])('uses the boundaries of the calendar day for %s', (text, range) => {
    expect(toEsQuery(text)).toEqual({ bool: { must: [creation(range)] } });
  });

  it.each([
    [`creation:'${TIMESTAMP}'`, { gte: ms(TIMESTAMP), lte: ms(TIMESTAMP) }],
    [`creation='${TIMESTAMP}'`, { gte: ms(TIMESTAMP), lte: ms(TIMESTAMP) }],
    [`creation>'${TIMESTAMP}'`, { gt: ms(TIMESTAMP) }],
    [`creation>='${TIMESTAMP}'`, { gte: ms(TIMESTAMP) }],
    [`creation<'${TIMESTAMP}'`, { lt: ms(TIMESTAMP) }],
    [`creation<='${TIMESTAMP}'`, { lte: ms(TIMESTAMP) }],
  ])('keeps the milliseconds of the timestamp for %s', (text, range) => {
    expect(toEsQuery(text)).toEqual({ bool: { must: [creation(range)] } });
  });

  it.each([
    ["creation:'yesterday'", { gte: ms('2024-01-16'), lt: ms('2024-01-17') }],
    // Weeks start on Sunday in the default locale
    ["creation<'last week'", { lt: ms('2024-01-07') }],
    ["creation:'last week'", { gte: ms('2024-01-07'), lt: ms('2024-01-14') }],
    ["creation:'last month'", { gte: ms('2023-12-01'), lt: ms('2024-01-01') }],
    ["creation:'2023-02'", { gte: ms('2023-02-01'), lt: ms('2023-03-01') }],
    ["creation>'last year'", { gte: ms('2024-01-01') }],
  ])('resolves the calendar period once for %s', (text, range) => {
    expect(toEsQuery(text)).toEqual({ bool: { must: [creation(range)] } });
  });

  it('excludes the whole day when the clause is negated', () => {
    expect(toEsQuery("-creation='2024-01-01'")).toEqual({
      bool: { must_not: [creation({ gte: JAN_1, lt: JAN_2 })] },
    });
  });

  it('excludes each negated clause on its own', () => {
    expect(toEsQuery("-creation<'2024-01-01' -creation>'2024-01-01'")).toEqual({
      bool: { must_not: [creation({ lt: JAN_1 }), creation({ gte: JAN_2 })] },
    });
  });

  it('matches any of the listed dates', () => {
    expect(toEsQuery("creation:('2024-01-01' or '2024-01-02')")).toEqual({
      bool: {
        must: [
          {
            bool: {
              should: [
                creation({ gte: JAN_1, lt: JAN_2 }),
                creation({ gte: JAN_2, lt: ms('2024-01-03') }),
              ],
            },
          },
        ],
      },
    });
  });

  it('converts clauses inside groups', () => {
    const should = [
      { bool: { must: [creation({ gte: JAN_1, lt: JAN_2 })] } },
      { bool: { must_not: [creation({ lt: JAN_1 })] } },
      { bool: { must: [{ match: { name: { query: 'foo', operator: 'and' } } }] } },
    ];
    const group = "(creation='2024-01-01' or -creation<'2024-01-01' or name:foo)";

    expect(toEsQuery(group)).toEqual({ bool: { must: [{ bool: { should } }] } });
    expect(toEsQuery(`-${group}`)).toEqual({ bool: { must_not: [{ bool: { should } }] } });
  });

  it('combines the creation date with other clauses', () => {
    expect(toEsQuery("foo -name:bar creation>='2024-01-01'")).toEqual({
      bool: {
        must: [{ simple_query_string: { query: '+foo' } }, creation({ gte: JAN_1 })],
        must_not: [{ match: { name: { query: 'bar', operator: 'and' } } }],
      },
    });
  });

  it.each(['', 'foo', 'name:foo -bar', '(name:foo or bar) baz'])(
    'leaves queries without a creation date to EUI: "%s"',
    (text) => {
      const query = Query.parse(text, { schema });
      expect(getApiKeysEsQuery(query)).toEqual(Query.toESQuery(query));
    }
  );
});
