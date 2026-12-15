/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InventoryRequestError } from '../../inventory/errors/inventory_request_error';
import { toSearchBarQueryFilter } from './search_bar_query_filter';

describe('toSearchBarQueryFilter', () => {
  it.each(['', '   '])('returns no filter for the query %p', (query) => {
    expect(toSearchBarQueryFilter({ language: 'kuery', query })).toBeUndefined();
    expect(toSearchBarQueryFilter({ language: 'lucene', query })).toBeUndefined();
  });

  it('turns a KQL query into a Query DSL filter', () => {
    const filter = toSearchBarQueryFilter({
      language: 'kuery',
      query: 'kubernetes.namespace: "checkout"',
    });

    expect(filter).toEqual({ bool: expect.any(Object) });
    expect(JSON.stringify(filter)).toContain('kubernetes.namespace');
    expect(JSON.stringify(filter)).toContain('checkout');
  });

  it('turns a Lucene query into a query_string filter', () => {
    const filter = toSearchBarQueryFilter({
      language: 'lucene',
      query: 'kubernetes.namespace:checkout',
    });

    expect(JSON.stringify(filter)).toContain('query_string');
    expect(JSON.stringify(filter)).toContain('kubernetes.namespace:checkout');
  });

  it('allows a leading wildcard, as the search bar does by default', () => {
    expect(() =>
      toSearchBarQueryFilter({ language: 'kuery', query: 'kubernetes.namespace: *shop' })
    ).not.toThrow();
  });

  it('answers a KQL query that cannot be parsed with a request error that says why', () => {
    const attempt = () =>
      toSearchBarQueryFilter({ language: 'kuery', query: 'kubernetes.namespace: (' });

    expect(attempt).toThrow(InventoryRequestError);
    expect(attempt).toThrow(/not valid KQL/);
  });
});
