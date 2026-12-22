/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BACKGROUND_FILTER } from './query_filters';

describe('query log filters', () => {
  it('hides only the built-in Kibana accounts, not API key searches', () => {
    expect(BACKGROUND_FILTER).toEqual({
      bool: {
        filter: [{ terms: { 'user.name': ['kibana_system', 'kibana', 'elastic/kibana'] } }],
        must_not: [{ term: { 'auth.type': 'API_KEY' } }, { exists: { field: 'apikey.id' } }],
      },
    });
  });
});
