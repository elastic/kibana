/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BACKGROUND_FILTER, getSourceFilter } from './query_filters';

describe('query log filters', () => {
  it('hides built-in users and _xpack without an expensive query', () => {
    expect(BACKGROUND_FILTER).toEqual({
      bool: {
        filter: [
          { terms: { 'user.name': ['kibana_system', 'kibana', 'elastic/kibana', '_xpack'] } },
        ],
        must_not: [{ term: { 'auth.type': 'API_KEY' } }, { exists: { field: 'apikey.id' } }],
      },
    });
  });

  it('matches a user row and excludes API-key searches', () => {
    expect(getSourceFilter('Alice', 'user')).toEqual({
      bool: {
        filter: [{ term: { 'user.name': 'Alice' } }],
        must_not: [{ term: { 'auth.type': 'API_KEY' } }, { exists: { field: 'apikey.id' } }],
      },
    });
  });

  it('matches one API key together with its owner, or the missing owner', () => {
    expect(getSourceFilter('reports', 'apiKey', 'Alice')).toEqual({
      bool: {
        filter: [{ term: { 'apikey.name': 'reports' } }, { term: { 'user.name': 'Alice' } }],
      },
    });
    expect(getSourceFilter('reports', 'apiKey')).toEqual({
      bool: {
        filter: [{ term: { 'apikey.name': 'reports' } }],
        must_not: [{ exists: { field: 'user.name' } }],
      },
    });
  });
});
