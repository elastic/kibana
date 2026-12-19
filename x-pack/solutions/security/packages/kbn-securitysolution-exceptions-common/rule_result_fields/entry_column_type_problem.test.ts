/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEntryColumnTypeProblem } from './entry_column_type_problem';

describe('getEntryColumnTypeProblem', () => {
  describe('operators', () => {
    it.each([
      'integer',
      'long',
      'unsigned_long',
      'double',
      'boolean',
      'ip',
      'version',
      'date',
      'date_nanos',
    ])('does not support "matches" on a %s column', (columnType) => {
      expect(getEntryColumnTypeProblem({ entryType: 'wildcard', columnType, value: 'a*' })).toEqual(
        {
          kind: 'operator_not_supported',
          entryType: 'wildcard',
        }
      );
    });

    it.each(['keyword', 'text'])('supports "matches" on a %s column', (columnType) => {
      expect(
        getEntryColumnTypeProblem({ entryType: 'wildcard', columnType, value: 'a*' })
      ).toBeUndefined();
    });

    it.each(['match', 'match_any'])('does not support %s on a double column', (entryType) => {
      expect(
        getEntryColumnTypeProblem({
          entryType,
          columnType: 'double',
          value: entryType === 'match' ? '1.5' : ['1.5'],
        })
      ).toEqual({ kind: 'operator_not_supported', entryType });
    });

    it('reports the operator even when the value is empty, because the operator is already known to fail', () => {
      expect(
        getEntryColumnTypeProblem({ entryType: 'wildcard', columnType: 'integer', value: '' })
      ).toEqual({
        kind: 'operator_not_supported',
        entryType: 'wildcard',
      });
    });

    it('does not report an exists entry, a type that is not supported or an entry type that is not supported', () => {
      expect(
        getEntryColumnTypeProblem({ entryType: 'exists', columnType: 'double', value: undefined })
      ).toBeUndefined();
      expect(
        getEntryColumnTypeProblem({ entryType: 'match', columnType: 'geo_point', value: 'x' })
      ).toBeUndefined();
      expect(
        getEntryColumnTypeProblem({ entryType: 'list', columnType: 'keyword', value: 'x' })
      ).toBeUndefined();
    });
  });

  describe('values', () => {
    it.each([
      ['keyword', 'anything at all'],
      ['text', 'anything at all'],
      ['boolean', 'true'],
      ['integer', '42'],
      ['integer', '-7'],
      ['long', '9223372036854775807'],
      ['long', '-9223372036854775808'],
      ['unsigned_long', '18446744073709551615'],
      ['ip', '10.0.0.1'],
      ['ip', '10.0.0.0/8'],
      ['ip', '2001:db8::1'],
      ['version', '8.19.0'],
      ['date', '2026-12-02'],
      ['date', '2026-12-02T10:00:00Z'],
      ['date_nanos', '2026-12-02T10:00:00.123456789Z'],
    ])('accepts %s value %s', (columnType, value) => {
      expect(getEntryColumnTypeProblem({ entryType: 'match', columnType, value })).toBeUndefined();
    });

    it.each([
      ['boolean', 'yes'],
      ['integer', 'ewew'],
      ['integer', '1.5'],
      ['integer', '2147483648'],
      ['long', '9223372036854775808'],
      ['long', '-9223372036854775809'],
      ['unsigned_long', '-1'],
      ['ip', '10.0.0'],
      ['ip', '10.0.0.0/99'],
      ['version', 'abc'],
      ['date', 'yesterday'],
      ['date', '2026-13-45'],
      ['date_nanos', '1960-01-01'],
    ])('rejects %s value %s', (columnType, value) => {
      expect(getEntryColumnTypeProblem({ entryType: 'match', columnType, value })).toEqual({
        kind: 'value_not_supported',
        values: [value],
      });
    });

    it('lists every value of an "is one of" entry that cannot be written, and not the others', () => {
      expect(
        getEntryColumnTypeProblem({
          entryType: 'match_any',
          columnType: 'integer',
          value: ['1', 'a', '2', 'b'],
        })
      ).toEqual({ kind: 'value_not_supported', values: ['a', 'b'] });
    });

    it('does not check an empty value, because the entry is not complete', () => {
      expect(
        getEntryColumnTypeProblem({ entryType: 'match', columnType: 'integer', value: '' })
      ).toBeUndefined();
      expect(
        getEntryColumnTypeProblem({ entryType: 'match_any', columnType: 'integer', value: [] })
      ).toBeUndefined();
      expect(
        getEntryColumnTypeProblem({ entryType: 'match', columnType: 'integer', value: undefined })
      ).toBeUndefined();
    });

    it('rejects a wildcard value that ends in a lone backslash or is too long', () => {
      expect(
        getEntryColumnTypeProblem({ entryType: 'wildcard', columnType: 'keyword', value: 'a\\' })
      ).toEqual({
        kind: 'value_not_supported',
        values: ['a\\'],
      });
      expect(
        getEntryColumnTypeProblem({
          entryType: 'wildcard',
          columnType: 'text',
          value: 'a'.repeat(1001),
        })
      ).toEqual({ kind: 'value_not_supported', values: ['a'.repeat(1001)] });
    });
  });
});
