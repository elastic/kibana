/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ESQL_OUTPUT_COLUMN_TYPES, isEsqlOutputColumnType } from './column_types';
import {
  DEFAULT_EXCEPTION_APPLIES_TO,
  EXCEPTION_APPLIES_TO,
  getExceptionAppliesTo,
  isEsqlOutputColumnsItem,
} from './applies_to';
import { ESQL_OUTPUT_COLUMN_ENTRY_TYPES, isEsqlOutputColumnEntryType } from './entry_support';

describe('column types', () => {
  it('lists the 11 types that the end of the query can test', () => {
    expect(ESQL_OUTPUT_COLUMN_TYPES).toHaveLength(11);
  });

  it.each([...ESQL_OUTPUT_COLUMN_TYPES])('recognizes %s', (type) => {
    expect(isEsqlOutputColumnType(type)).toBe(true);
  });

  it.each(['geo_point', 'unsupported', 'object', 'Keyword', '', 1, null, undefined])(
    'does not recognize %p',
    (type) => {
      expect(isEsqlOutputColumnType(type)).toBe(false);
    }
  );
});

describe('applies_to', () => {
  it('defaults to the source documents', () => {
    expect(DEFAULT_EXCEPTION_APPLIES_TO).toBe('source_documents');
    expect(getExceptionAppliesTo({})).toBe('source_documents');
    expect(getExceptionAppliesTo({ applies_to: null })).toBe('source_documents');
    expect(isEsqlOutputColumnsItem({})).toBe(false);
  });

  it('recognizes an item that applies to the ES|QL output columns', () => {
    const item = { applies_to: EXCEPTION_APPLIES_TO.ESQL_OUTPUT_COLUMNS };
    expect(getExceptionAppliesTo(item)).toBe('esql_output_columns');
    expect(isEsqlOutputColumnsItem(item)).toBe(true);
  });
});

describe('entry types', () => {
  it('only accepts match, match_any, wildcard and exists entries', () => {
    expect([...ESQL_OUTPUT_COLUMN_ENTRY_TYPES]).toEqual([
      'match',
      'match_any',
      'wildcard',
      'exists',
    ]);
    expect(isEsqlOutputColumnEntryType('list')).toBe(false);
    expect(isEsqlOutputColumnEntryType('nested')).toBe(false);
    expect(isEsqlOutputColumnEntryType(undefined)).toBe(false);
  });
});
