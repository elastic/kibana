/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { hasTopHits, removeHiddenFieldsFromTopHits } from './remove_acl_from_top_hits';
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

describe('removeHiddenFieldsFromTopHits', () => {
  it('removes ACL keys from a top-level top_hits result', () => {
    expect(removeHiddenFieldsFromTopHits({ top: topHits(hitWithAcl()) })).toEqual({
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
    expect(removeHiddenFieldsFromTopHits(response)).toEqual({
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
    expect(removeHiddenFieldsFromTopHits(response)).toEqual({
      byFilter: { buckets: { recent: { doc_count: 1, top: topHits(cleanHit) } } },
    });
  });

  it('removes ACL keys under a single-bucket aggregation', () => {
    const response = {
      recent: { doc_count: 1, nested: { doc_count: 1, top: topHits(hitWithAcl()) } },
    };
    expect(removeHiddenFieldsFromTopHits(response)).toEqual({
      recent: { doc_count: 1, nested: { doc_count: 1, top: topHits(cleanHit) } },
    });
  });

  it('keeps hits without fields or highlight unchanged', () => {
    const hit = { _id: 'dashboard:1', _source: { dashboard: { title: 'Sales' } } };
    expect(removeHiddenFieldsFromTopHits({ top: topHits(hit) })).toEqual({ top: topHits(hit) });
  });

  it('keeps other aggregation results unchanged', () => {
    const response = {
      byType: { buckets: [{ key: 'dashboard', doc_count: 2 }] },
      max: { value: 3 },
    };
    expect(removeHiddenFieldsFromTopHits(response)).toEqual(response);
  });
});

describe('removeHiddenFieldsFromTopHits with the _find rules', () => {
  const rules: FindAggregationRules = { namespaces: true, encryptedAttributes: ['bar.ssl.key'] };
  // Fields that wildcard `docvalue_fields` or `stored_fields` entries return.
  const visibleFields = { 'bar.name': ['x'], 'bar.ssl.certificate': ['c'] };
  const ruleFields = {
    'bar.ssl.key': ['k'],
    'bar.ssl.key.raw': ['k'],
    namespaces: ['default', 'private'],
    'namespaces.keyword': ['private'],
  };
  const hit = (fields: Record<string, unknown>) => ({ _id: 'bar:1', fields });
  const allFields = hit({ ...visibleFields, ...ruleFields, 'acl.owner.id': ['u'] });

  it.each([
    ['at the root', (top: object) => ({ top })],
    ['under buckets', (top: object) => ({ byType: { buckets: [{ key: 'bar', top }] } })],
    ['under a nested', (top: object) => ({ refs: { doc_count: 1, top } })],
  ])('removes the fields they hide %s', (_, response) => {
    expect(removeHiddenFieldsFromTopHits(response(topHits(allFields)), rules)).toEqual(
      response(topHits(hit(visibleFields)))
    );
  });

  it('keeps namespaces when the rules do not restrict them', () => {
    expect(
      removeHiddenFieldsFromTopHits(
        { top: topHits(allFields) },
        { namespaces: false, encryptedAttributes: [] }
      )
    ).toEqual({ top: topHits(hit({ ...visibleFields, ...ruleFields })) });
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
