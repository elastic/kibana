/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeFindingHit, normalizeFindingSource } from './normalize_finding_source';

const nestedSource = {
  '@timestamp': '2026-12-21T00:00:00.000Z',
  data_stream: { dataset: 'cloud_security_posture.findings' },
  rule: { id: 'rule-1', name: 'Rule One', benchmark: { id: 'cis_aws' }, tags: ['CIS', 'AWS'] },
  resource: { id: 'resource-1' },
  result: { evaluation: 'passed' },
};

const flatSource = {
  '@timestamp': '2026-12-21T00:00:00.000Z',
  'data_stream.dataset': 'cloud_security_posture.findings',
  'rule.id': 'rule-1',
  'rule.name': 'Rule One',
  'rule.benchmark.id': 'cis_aws',
  'rule.tags': ['CIS', 'AWS'],
  'resource.id': 'resource-1',
  'result.evaluation': 'passed',
};

describe('normalizeFindingSource', () => {
  it('returns a nested source unchanged', () => {
    expect(normalizeFindingSource(nestedSource)).toEqual(nestedSource);
  });

  it('expands a flat source into nested objects', () => {
    expect(normalizeFindingSource(flatSource)).toEqual(nestedSource);
  });

  it('expands a source mixing nested objects and dotted keys', () => {
    const { rule, ...rest } = nestedSource;
    const mixedSource = {
      ...rest,
      rule: { id: rule.id, tags: rule.tags },
      'rule.name': rule.name,
      'rule.benchmark.id': 'cis_aws',
    };

    expect(normalizeFindingSource(mixedSource)).toEqual(nestedSource);
  });

  it('keeps dotted keys that precede the nested object they belong to', () => {
    const { rule, ...rest } = nestedSource;
    const mixedSource = {
      'rule.name': rule.name,
      'rule.benchmark.id': 'cis_aws',
      rule: { id: rule.id, tags: rule.tags },
      ...rest,
    };

    expect(normalizeFindingSource(mixedSource)).toEqual(nestedSource);
  });

  it('expands dotted keys inside arrays of objects', () => {
    expect(
      normalizeFindingSource({ 'vulnerability.reference': [{ 'link.url': 'https://cve.org' }] })
    ).toEqual({ vulnerability: { reference: [{ link: { url: 'https://cve.org' } }] } });
  });

  it('does not mutate the given source', () => {
    const source = { ...flatSource };
    normalizeFindingSource(source);

    expect(source).toEqual(flatSource);
  });
});

describe('normalizeFindingHit', () => {
  it('returns a hit without _source unchanged', () => {
    const hit = { _id: '1', _index: 'index', _source: undefined };

    expect(normalizeFindingHit(hit)).toBe(hit);
  });

  it('expands a flat _source', () => {
    expect(normalizeFindingHit({ _id: '1', _source: flatSource })).toEqual({
      _id: '1',
      _source: nestedSource,
    });
  });

  it('fills in values the _source omits from the fields response', () => {
    const { 'data_stream.dataset': dataset, ...sourceWithoutDataset } = flatSource;
    const hit = {
      _id: '1',
      _source: sourceWithoutDataset,
      fields: { 'data_stream.dataset': [dataset], 'data_stream.type': ['logs'] },
    };

    expect(normalizeFindingHit(hit)._source).toEqual({
      ...nestedSource,
      data_stream: { dataset, type: 'logs' },
    });
  });

  it('keeps the _source value over the fields response', () => {
    const hit = {
      _id: '1',
      _source: nestedSource,
      fields: { 'data_stream.dataset': ['other.dataset'] },
    };

    expect(normalizeFindingHit(hit)._source).toEqual(nestedSource);
  });

  it('keeps multi-value fields as arrays', () => {
    const hit = {
      _id: '1',
      _source: { 'rule.id': 'rule-1' },
      fields: { 'event.category': ['configuration', 'host'] },
    };

    expect(normalizeFindingHit(hit)._source).toEqual({
      rule: { id: 'rule-1' },
      event: { category: ['configuration', 'host'] },
    });
  });
});
