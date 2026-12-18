/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { containsQuery, escapeWildcard, summarySearchQuery } from './wildcard';

describe('escapeWildcard', () => {
  it('escapes the characters a wildcard pattern reads, so they match themselves', () => {
    expect(escapeWildcard('a*b?c\\d')).toBe('a\\*b\\?c\\\\d');
    expect(escapeWildcard('plain-text_1')).toBe('plain-text_1');
  });
});

describe('containsQuery', () => {
  it('matches the text anywhere in the field, whatever its case', () => {
    expect(containsQuery('url.full', 'Pay*')).toEqual({
      wildcard: { 'url.full': { value: '*Pay\\**', case_insensitive: true } },
    });
  });

  it('leaves the case alone for a field that is stored in lowercase', () => {
    expect(containsQuery('search', 'maya', { caseInsensitive: false })).toEqual({
      wildcard: { search: { value: '*maya*' } },
    });
  });
});

describe('summarySearchQuery', () => {
  it('searches the lowercase `search` field with the trimmed, lowercased term', () => {
    expect(summarySearchQuery('  Maya.Chen ')).toEqual({
      wildcard: { search: { value: '*maya.chen*' } },
    });
  });
});
