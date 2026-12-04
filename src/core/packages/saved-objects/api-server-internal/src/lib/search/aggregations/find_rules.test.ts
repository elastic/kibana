/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { hasRootNamespacesTerms, scopeNamespacesTerms } from './find_rules';

type Aggs = Record<string, estypes.AggregationsAggregationContainer>;

const spacesTerms = (include?: string[]): Aggs => ({
  spaces: { terms: { field: 'namespaces', ...(include && { include }) } },
});
const nested = (aggs: Aggs): Aggs => ({ refs: { nested: { path: 'references' }, aggs } });
const backAtRoot = (aggs: Aggs, path?: string): Aggs =>
  nested({ back: { reverse_nested: path ? { path } : {}, aggregations: aggs } });

describe('hasRootNamespacesTerms', () => {
  it.each([
    ['at the root', spacesTerms()],
    ['under a bucket aggregation', { t: { terms: { field: 'type' }, aggs: spacesTerms() } }],
    ['back at the root after reverse_nested', backAtRoot(spacesTerms())],
  ])('finds a terms on namespaces %s', (_, aggs) => {
    expect(hasRootNamespacesTerms(aggs as Aggs)).toBe(true);
  });

  it.each([
    ['in nested scope', nested(spacesTerms())],
    ['after a reverse_nested with a path', backAtRoot(spacesTerms(), 'references')],
    ['on another field', { t: { terms: { field: 'type' } } }],
  ])('ignores a terms %s', (_, aggs) => {
    expect(hasRootNamespacesTerms(aggs as Aggs)).toBe(false);
  });
});

describe('scopeNamespacesTerms', () => {
  const authorized = ['default', 'space-a', '*'];

  it('includes the authorized spaces when the caller gives no list', () => {
    expect(scopeNamespacesTerms(spacesTerms(), authorized)).toEqual(spacesTerms(authorized));
  });

  it('intersects the caller list with the authorized spaces, without adding * back', () => {
    expect(
      scopeNamespacesTerms(spacesTerms(['private', 'space-a', 'default']), authorized)
    ).toEqual(spacesTerms(['space-a', 'default']));
  });

  it('deduplicates the spaces', () => {
    expect(scopeNamespacesTerms(spacesTerms(), ['default', 'default', '*'])).toEqual(
      spacesTerms(['default', '*'])
    );
  });

  it('includes a value no space can have when nothing is left', () => {
    expect(scopeNamespacesTerms(spacesTerms(['private']), authorized)).toEqual(spacesTerms(['']));
    expect(scopeNamespacesTerms(backAtRoot(spacesTerms(['private'])), authorized)).toEqual(
      backAtRoot(spacesTerms(['']))
    );
  });

  it('refuses more than 10000 spaces', () => {
    const spaces = Array.from({ length: 10_001 }, (_, i) => `space-${i}`);
    expect(() => scopeNamespacesTerms(spacesTerms(), spaces)).toThrow(
      'a terms aggregation on namespaces can include at most 10000 spaces'
    );
    expect(() => scopeNamespacesTerms(spacesTerms(), spaces.slice(1))).not.toThrow();
  });

  it('scopes under aggs and aggregations, and leaves nested scope and other fields alone', () => {
    const aggs: Aggs = {
      t: { terms: { field: 'type' }, aggs: spacesTerms(), aggregations: spacesTerms(['x']) },
      ...nested(spacesTerms()),
    };
    expect(scopeNamespacesTerms(aggs, authorized)).toEqual({
      t: {
        terms: { field: 'type' },
        aggs: spacesTerms(authorized),
        aggregations: spacesTerms(['']),
      },
      ...nested(spacesTerms()),
    });
  });
});
