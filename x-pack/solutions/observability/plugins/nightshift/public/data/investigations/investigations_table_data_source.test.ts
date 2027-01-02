/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toListInvestigationsQuery } from './investigations_table_data_source';

describe('toListInvestigationsQuery', () => {
  it('maps the Content List page, sort, search, filters and created window onto the list API query', () => {
    expect(
      toListInvestigationsQuery(
        {
          searchQuery: '  checkout ',
          filters: {
            status: { include: ['open'], exclude: [] },
            assignee: { include: ['none', 'u_bob'], exclude: [] },
            severity: { include: [], exclude: ['low'] },
          },
          sort: { field: 'severity', direction: 'asc' },
          page: { index: 2, size: 20 },
        },
        { createdAfter: '2026-12-27T00:00:00.000Z' }
      )
    ).toEqual({
      page: 3,
      per_page: 20,
      sort_field: 'severity',
      sort_order: 'asc',
      query: 'checkout',
      status: ['open'],
      assignee: ['none', 'u_bob'],
      created_after: '2026-12-27T00:00:00.000Z',
    });
  });

  it('falls back to last updated, descending, for a sort the API does not support', () => {
    expect(
      toListInvestigationsQuery(
        {
          searchQuery: '',
          filters: {},
          sort: { field: 'createdBy', direction: 'asc' },
          page: { index: 0, size: 10 },
        },
        {}
      )
    ).toEqual({ page: 1, per_page: 10, sort_field: 'updated_at', sort_order: 'desc' });
  });
});
