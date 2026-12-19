/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ESQL_OUTPUT_COLUMN_TYPES, isEsqlOutputColumnType } from './column_types';
import { EXCEPTION_APPLIES_TO, isRuleResultFieldsItem } from './applies_to';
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
  it('applies to the source documents when it is not set', () => {
    expect(isRuleResultFieldsItem({})).toBe(false);
    expect(isRuleResultFieldsItem({ applies_to: null })).toBe(false);
  });

  it('recognizes an item that applies to the ES|QL output columns', () => {
    const item = { applies_to: EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS };
    expect(isRuleResultFieldsItem(item)).toBe(true);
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
