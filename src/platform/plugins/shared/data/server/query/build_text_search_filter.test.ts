/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildTextSearchFilter } from './build_text_search_filter';

describe('buildTextSearchFilter', () => {
  const field = 'type.attributes.name';

  it('should use the given field', () => {
    expect(buildTextSearchFilter({ field, search: 'foo' })).toBe(
      'type.attributes.name:((*foo* OR "foo"))'
    );
  });

  it('should require every word to match', () => {
    expect(buildTextSearchFilter({ field, search: 'foo bar' })).toBe(
      'type.attributes.name:((*foo* OR "foo") AND (*bar* OR "bar"))'
    );
  });

  it('should ignore punctuation and extra whitespace', () => {
    expect(buildTextSearchFilter({ field, search: '  foo <>  bar! ' })).toBe(
      'type.attributes.name:((*foo* OR "foo") AND (*bar* OR "bar"))'
    );
  });

  it('should not escape and/or/not words because every word is a wildcard value', () => {
    expect(buildTextSearchFilter({ field, search: 'not foo and bar or baz' })).toBe(
      'type.attributes.name:((*not* OR "not") AND (*foo* OR "foo") AND (*and* OR "and") AND (*bar* OR "bar") AND (*or* OR "or") AND (*baz* OR "baz"))'
    );
  });

  it('should keep non-ASCII words', () => {
    expect(buildTextSearchFilter({ field, search: '通信障害 Привет' })).toBe(
      'type.attributes.name:((*通信障害* OR "通信障害") AND (*Привет* OR "Привет"))'
    );
  });

  it('should search accented words in precomposed and decomposed forms', () => {
    const expected = 'type.attributes.name:((*café* OR "café" OR *café* OR "café"))';
    expect(buildTextSearchFilter({ field, search: 'café' })).toBe(expected);
    expect(buildTextSearchFilter({ field, search: 'café' })).toBe(expected);
  });

  it('should return undefined when there is nothing searchable', () => {
    expect(buildTextSearchFilter({ field, search: '' })).toBeUndefined();
    expect(buildTextSearchFilter({ field, search: ' <> !? ' })).toBeUndefined();
  });
});
