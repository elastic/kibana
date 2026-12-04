/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  hasTopHits,
  removeAclFromTopHits,
  removeHiddenFieldsFromTopHits,
} from './remove_acl_from_top_hits';
import type { FindAggregationRules } from './find_rules';

const hitWithAcl = () => ({
  _id: 'dashboard:1',
  _source: { dashboard: { title: 'Sales' } },
  fields: { 'dashboard.title': ['Sales'], 'acl.owner.id': ['u_owner'], acl: ['x'] },
  highlight: { 'dashboard.title': ['<em>Sales</em>'], 'acl.owner.id': ['<em>u_owner</em>'] },
  sort: [1],
});

const cleanHit = {
  _id: 'dashboard:1',
  _source: { dashboard: { title: 'Sales' } },
  fields: { 'dashboard.title': ['Sales'] },
  highlight: { 'dashboard.title': ['<em>Sales</em>'] },
  sort: [1],
};

const topHits = (hit: object) => ({ hits: { total: { value: 1 }, max_score: 1, hits: [hit] } });

describe('removeAclFromTopHits', () => {
  it('removes ACL keys from a top-level top_hits result', () => {
    expect(removeAclFromTopHits({ top: topHits(hitWithAcl()) })).toEqual({
      top: topHits(cleanHit),
    });
  });

  it('removes ACL keys under terms buckets', () => {
    const response = {
      byType: {
        buckets: [
          { key: 'dashboard', doc_count: 1, top: topHits(hitWithAcl()) },
          { key: 'index-pattern', doc_count: 1, top: topHits(hitWithAcl()) },
        ],
      },
    };
    expect(removeAclFromTopHits(response)).toEqual({
      byType: {
        buckets: [
          { key: 'dashboard', doc_count: 1, top: topHits(cleanHit) },
          { key: 'index-pattern', doc_count: 1, top: topHits(cleanHit) },
        ],
      },
    });
  });

  it('removes ACL keys under keyed filters buckets', () => {
    const response = {
      byFilter: { buckets: { recent: { doc_count: 1, top: topHits(hitWithAcl()) } } },
    };
    expect(removeAclFromTopHits(response)).toEqual({
      byFilter: { buckets: { recent: { doc_count: 1, top: topHits(cleanHit) } } },
    });
  });

  it('removes ACL keys under a single-bucket aggregation', () => {
    const response = {
      recent: { doc_count: 1, nested: { doc_count: 1, top: topHits(hitWithAcl()) } },
    };
    expect(removeAclFromTopHits(response)).toEqual({
      recent: { doc_count: 1, nested: { doc_count: 1, top: topHits(cleanHit) } },
    });
  });

  it('keeps hits without fields or highlight unchanged', () => {
    const hit = { _id: 'dashboard:1', _source: { dashboard: { title: 'Sales' } } };
    expect(removeAclFromTopHits({ top: topHits(hit) })).toEqual({ top: topHits(hit) });
  });

  it('keeps other aggregation results unchanged', () => {
    const response = {
      byType: { buckets: [{ key: 'dashboard', doc_count: 2 }] },
      max: { value: 3 },
    };
    expect(removeAclFromTopHits(response)).toEqual(response);
  });
});

describe('removeHiddenFieldsFromTopHits', () => {
  type Request = Record<string, estypes.AggregationsAggregationContainer>;

  const rules: FindAggregationRules = { namespaces: true, encryptedAttributes: ['bar.ssl.key'] };
  // Fields that wildcard `docvalue_fields` or `stored_fields` entries return.
  const hit = () => ({
    _id: 'bar:1',
    _source: { bar: { name: 'x' } },
    fields: {
      'bar.name': ['x'],
      'bar.ssl.certificate': ['c'],
      'bar.ssl.key': ['k'],
      'bar.ssl.key.raw': ['k'],
      namespaces: ['default', 'private'],
      'namespaces.keyword': ['private'],
      'acl.owner.id': ['u'],
    },
  });
  const nestedHit = {
    ...hit(),
    fields: {
      'bar.name': ['x'],
      'bar.ssl.certificate': ['c'],
      'bar.ssl.key': ['k'],
      'bar.ssl.key.raw': ['k'],
      namespaces: ['default', 'private'],
      'namespaces.keyword': ['private'],
    },
  };
  const rootHit = { ...hit(), fields: { 'bar.name': ['x'], 'bar.ssl.certificate': ['c'] } };
  const top: Request = { top: { top_hits: {} } };
  const nested = (aggs: Request): Request => ({ refs: { nested: { path: 'references' }, aggs } });

  it.each([
    ['at the root', top, { top: topHits(hit()) }, { top: topHits(rootHit) }],
    [
      'under array buckets',
      { byType: { terms: { field: 'type' }, aggs: top } },
      { byType: { buckets: [{ key: 'bar', top: topHits(hit()) }] } },
      { byType: { buckets: [{ key: 'bar', top: topHits(rootHit) }] } },
    ],
    [
      'under keyed buckets and aggregations',
      { byFilter: { filters: { filters: {} }, aggregations: top } },
      { byFilter: { buckets: { recent: { doc_count: 1, top: topHits(hit()) } } } },
      { byFilter: { buckets: { recent: { doc_count: 1, top: topHits(rootHit) } } } },
    ],
    [
      'under keyed histogram buckets',
      { byDay: { histogram: { field: 'updated_at', interval: 1, keyed: true }, aggs: top } },
      { byDay: { buckets: { '1': { doc_count: 1, top: topHits(hit()) } } } },
      { byDay: { buckets: { '1': { doc_count: 1, top: topHits(rootHit) } } } },
    ],
    [
      'under a single-bucket filter',
      { recent: { filter: { term: { type: 'bar' } }, aggs: top } },
      { recent: { doc_count: 1, top: topHits(hit()) } },
      { recent: { doc_count: 1, top: topHits(rootHit) } },
    ],
    [
      'back at the root after reverse_nested',
      nested({ back: { reverse_nested: {}, aggs: top } }),
      { refs: { doc_count: 1, back: { doc_count: 1, top: topHits(hit()) } } },
      { refs: { doc_count: 1, back: { doc_count: 1, top: topHits(rootHit) } } },
    ],
    [
      'only of the ACL in nested scope',
      nested(top),
      { refs: { doc_count: 1, top: topHits(hit()) } },
      { refs: { doc_count: 1, top: topHits(nestedHit) } },
    ],
    [
      'only of the ACL after a reverse_nested with a path',
      nested({ back: { reverse_nested: { path: 'references' }, aggs: top } }),
      { refs: { doc_count: 1, back: { doc_count: 1, top: topHits(hit()) } } },
      { refs: { doc_count: 1, back: { doc_count: 1, top: topHits(nestedHit) } } },
    ],
  ])('removes hidden fields %s', (_, request, response, expected) => {
    expect(removeHiddenFieldsFromTopHits(response, request as Request, rules)).toEqual(expected);
  });

  it('removes only the ACL without the rules, like removeAclFromTopHits', () => {
    const response = { byType: { buckets: [{ key: 'bar', top: topHits(hit()) }] } };
    const request: Request = { byType: { terms: { field: 'type' }, aggs: top } };
    expect(removeHiddenFieldsFromTopHits(response, request)).toEqual(
      removeAclFromTopHits(response)
    );
    expect(removeHiddenFieldsFromTopHits(response, request)).toEqual({
      byType: { buckets: [{ key: 'bar', top: topHits(nestedHit) }] },
    });
  });

  it('keeps namespaces when the rules do not restrict them', () => {
    expect(
      removeHiddenFieldsFromTopHits({ top: topHits(hit()) }, top, {
        namespaces: false,
        encryptedAttributes: [],
      })
    ).toEqual({ top: topHits(nestedHit) });
  });

  it('keeps results that the request does not describe unchanged', () => {
    const response = { other: topHits(hit()), max: { value: 3 }, top: null };
    expect(removeHiddenFieldsFromTopHits(response, top, rules)).toEqual(
      removeAclFromTopHits(response)
    );
  });
});

describe('hasTopHits', () => {
  it('finds a top_hits at the root', () => {
    expect(hasTopHits({ top: { top_hits: { size: 1 } } })).toBe(true);
  });

  it('finds a top_hits under aggs and under aggregations', () => {
    expect(
      hasTopHits({ byType: { terms: { field: 'type' }, aggs: { top: { top_hits: {} } } } })
    ).toBe(true);
    expect(
      hasTopHits({ byType: { terms: { field: 'type' }, aggregations: { top: { top_hits: {} } } } })
    ).toBe(true);
  });

  it('is false without a top_hits', () => {
    expect(
      hasTopHits({ byType: { terms: { field: 'type' }, aggs: { max: { max: { field: 'a' } } } } })
    ).toBe(false);
  });
});
