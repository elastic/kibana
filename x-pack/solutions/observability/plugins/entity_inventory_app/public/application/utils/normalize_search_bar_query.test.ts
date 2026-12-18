/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeSearchBarQuery } from './normalize_search_bar_query';

describe('normalizeSearchBarQuery', () => {
  it.each(['kuery', 'lucene'])('keeps a %s query', (language) => {
    expect(normalizeSearchBarQuery({ language, query: 'host.name: web*' })).toEqual({
      language,
      query: 'host.name: web*',
    });
  });

  it('trims the text of the query', () => {
    expect(normalizeSearchBarQuery({ language: 'kuery', query: '  host.name: web*  ' })).toEqual({
      language: 'kuery',
      query: 'host.name: web*',
    });
  });

  it.each([
    ['no query', undefined],
    ['an empty query', { language: 'kuery', query: '' }],
    ['a query of only spaces', { language: 'lucene', query: '   ' }],
    ['a query in an unknown language', { language: 'sql', query: 'host.name: web*' }],
    ['a query that is not text', { language: 'kuery', query: { match_all: {} } }],
  ])('returns nothing for %s', (_label, query) => {
    expect(normalizeSearchBarQuery(query)).toBeUndefined();
  });
});
