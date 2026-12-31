/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ESQLVariableType, type ESQLControlVariable } from '@kbn/esql-types';
import { getNumericBucketBounds } from './get_numeric_bucket_bounds';

const getBounds = (query: string, esqlVariables?: ESQLControlVariable[]) =>
  Object.fromEntries(getNumericBucketBounds(query, esqlVariables));

const createVariable = (key: string, value: ESQLControlVariable['value']): ESQLControlVariable => ({
  key,
  value,
  type: ESQLVariableType.VALUES,
});

describe('getNumericBucketBounds', () => {
  describe('column names', () => {
    it('uses the alias', () => {
      expect(
        getBounds('FROM logs | STATS count = COUNT(*) BY b = BUCKET(bytes, 20, 0, 20000)')
      ).toEqual({ b: { from: 0, to: 20000 } });
    });

    it('unquotes a quoted alias and keeps a dotted one', () => {
      expect(
        getBounds(
          'FROM logs | STATS COUNT(*) BY `my b` = BUCKET(bytes, 20, 0, 10), a.b = BUCKET(bytes, 20, 0, 5)'
        )
      ).toEqual({ 'my b': { from: 0, to: 10 }, 'a.b': { from: 0, to: 5 } });
    });

    it('uses the source text, with its spacing, when there is no alias', () => {
      expect(getBounds('FROM logs | STATS COUNT(*) BY BUCKET(bytes,  20, 0, 20000)')).toEqual({
        'BUCKET(bytes,  20, 0, 20000)': { from: 0, to: 20000 },
      });
    });
  });

  describe('supported queries', () => {
    it('reads the BIN alias of BUCKET', () => {
      expect(getBounds('FROM logs | STATS COUNT(*) BY b = BIN(bytes, 20, 0, 100)')).toEqual({
        b: { from: 0, to: 100 },
      });
    });

    it('reads INLINE STATS', () => {
      expect(
        getBounds('FROM logs | INLINE STATS COUNT(*) BY b = BUCKET(bytes, 20, 0, 100)')
      ).toEqual({ b: { from: 0, to: 100 } });
    });

    it('reads negative, decimal and exponent bounds', () => {
      expect(getBounds('FROM logs | STATS COUNT(*) BY b = BUCKET(bytes, 20, -0.5, 1.5e3)')).toEqual(
        { b: { from: -0.5, to: 1500 } }
      );
    });

    it('reads the bounds when BUCKET has options', () => {
      expect(
        getBounds(
          'FROM logs | STATS COUNT(*) BY b = BUCKET(bytes, 20, 0, 100, {"include_empty_buckets": true})'
        )
      ).toEqual({ b: { from: 0, to: 100 } });
    });

    it('returns only the bucket columns among several groupings', () => {
      expect(
        getBounds('FROM logs | STATS COUNT(*) BY host, b = BUCKET(bytes, 20, 0, 100), ext = agent')
      ).toEqual({ b: { from: 0, to: 100 } });
    });
  });

  describe('params', () => {
    const query = 'FROM logs | STATS COUNT(*) BY b = BUCKET(bytes, 20, ?lo, ?hi)';

    it('resolves numeric variables', () => {
      expect(getBounds(query, [createVariable('lo', 0), createVariable('hi', 500)])).toEqual({
        b: { from: 0, to: 500 },
      });
    });

    it('skips missing, string and multi-value variables', () => {
      expect(getBounds(query)).toEqual({});
      expect(getBounds(query, [createVariable('lo', 0)])).toEqual({});
      expect(getBounds(query, [createVariable('lo', 0), createVariable('hi', '500')])).toEqual({});
      expect(getBounds(query, [createVariable('lo', 0), createVariable('hi', [500])])).toEqual({});
    });
  });

  describe('unsupported bounds', () => {
    it.each([
      ['a bucket size instead of bounds', 'BUCKET(bytes, 1000.)'],
      ['date strings', 'BUCKET(@timestamp, 20, "2026-01-01", "2026-06-01")'],
      ['expressions', 'BUCKET(bytes, 20, 0, 10 * 10)'],
      ['a bucket inside another expression', 'BUCKET(bytes, 20, 0, 100) + 1'],
      ['other functions', 'ROUND(bytes, 20, 0, 100)'],
    ])('skips %s', (_description, expression) => {
      expect(getBounds(`FROM logs | STATS COUNT(*) BY b = ${expression}`)).toEqual({});
    });
  });

  describe('redefined columns', () => {
    const query = 'FROM logs | STATS c = COUNT(*) BY b = BUCKET(bytes, 20, 0, 100)';

    it('uses the last definition', () => {
      expect(getBounds(`${query} | STATS COUNT(*) BY b = BUCKET(c, 10, 5, 50)`)).toEqual({
        b: { from: 5, to: 50 },
      });
    });

    it('clears the bounds when the last definition has none', () => {
      expect(getBounds(`${query} | STATS COUNT(*) BY b = BUCKET(c, 10.)`)).toEqual({});
      expect(getBounds(`${query} | EVAL b = b * 2`)).toEqual({});
      expect(getBounds(`${query} | STATS b = MAX(c)`)).toEqual({});
    });

    it('keeps the bounds when a later STATS groups by the same column', () => {
      expect(getBounds(`${query} | STATS MAX(c) BY b`)).toEqual({ b: { from: 0, to: 100 } });
    });

    it('does not follow renames', () => {
      expect(getBounds(`${query} | RENAME b AS renamed`)).not.toHaveProperty('renamed');
    });
  });

  it('returns nothing for a query without buckets', () => {
    expect(getBounds('')).toEqual({});
    expect(getBounds('FROM logs | LIMIT 10')).toEqual({});
  });
});
