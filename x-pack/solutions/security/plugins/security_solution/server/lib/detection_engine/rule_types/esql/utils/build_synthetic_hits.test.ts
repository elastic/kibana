/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSyntheticHits } from './build_synthetic_hits';

describe('buildSyntheticHits', () => {
  const noFields = new Set<string>();

  it('uses the _source cell as the document and overlays the other columns on it', () => {
    const { hits, indicesMissingSource } = buildSyntheticHits({
      results: [
        {
          _id: 'doc-1',
          _index: 'logs-1',
          _version: 2,
          _source: {
            host: { name: 'host-1', os: 'linux' },
            threat: { enrichments: [{ matched: { atomic: '1.1.1.1' } }] },
          },
          'host.name': 'HOST-1',
          computed: 'yes',
        },
      ],
      isRuleAggregating: false,
      fieldColumnNames: noFields,
    });

    expect(hits).toEqual([
      {
        _id: 'doc-1',
        _index: 'logs-1',
        _version: 2,
        // the shape of the `fields` API: every leaf under its dotted path, wrapped in an array
        fields: {
          'host.os': ['linux'],
          'host.name': ['HOST-1'],
          computed: ['yes'],
          'threat.enrichments': [{ matched: { atomic: '1.1.1.1' } }],
        },
        _source: {
          host: { os: 'linux' },
          'host.name': 'HOST-1',
          computed: 'yes',
          threat: { enrichments: [{ matched: { atomic: '1.1.1.1' } }] },
        },
      },
    ]);
    expect(indicesMissingSource.size).toBe(0);
  });

  it('does not share the _source object between the hit and the row', () => {
    const results = [{ _id: 'doc-1', _index: 'logs-1', _source: { a: 1 }, b: 2 }];

    const { hits } = buildSyntheticHits({
      results,
      isRuleAggregating: false,
      fieldColumnNames: noFields,
    });
    hits[0]._source!.c = 3;

    // mergeEsqlResultInSource mutates its input: the row's _source is the hit's document
    expect(results[0]._source).toEqual({ a: 1, b: 2, c: 3 });
  });

  it('leaves null leaves out of the fields map', () => {
    const { hits } = buildSyntheticHits({
      results: [{ _id: 'doc-1', _index: 'logs-1', _source: { a: null, b: { c: null, d: 1 } } }],
      isRuleAggregating: false,
      fieldColumnNames: noFields,
    });

    expect(hits[0].fields).toEqual({ 'b.d': [1] });
  });

  it('leaves reserved metadata columns out of the fields map, like the fields API does', () => {
    // the alert wrappers strip these from _source; the missing-fields merge would re-add any
    // the fields map still carried, and Elasticsearch rejects an alert with `_index_mode`
    const { hits } = buildSyntheticHits({
      results: [
        {
          _id: 'doc-1',
          _index: 'logs-1',
          _source: { a: 1 },
          _index_mode: 'standard',
          _ignored: ['b'],
        },
      ],
      isRuleAggregating: false,
      fieldColumnNames: noFields,
    });

    expect(hits[0]._source).toEqual({ a: 1, _index_mode: 'standard', _ignored: ['b'] });
    expect(hits[0].fields).toEqual({ a: [1] });
  });

  it('hands the runtime and alias columns over as fields, wrapped in arrays', () => {
    const { hits } = buildSyntheticHits({
      results: [
        {
          _id: 'doc-1',
          _index: 'logs-1',
          _version: 1,
          _source: { user: { name: 'alice' } },
          'host.hostname_upper': 'ALPHA',
          'user.account': 'alice',
          tags: ['a', 'b'],
        },
      ],
      isRuleAggregating: false,
      fieldColumnNames: new Set(['host.hostname_upper', 'user.account', 'tags']),
    });

    expect(hits[0].fields).toEqual({
      'user.name': ['alice'],
      'host.hostname_upper': ['ALPHA'],
      'user.account': ['alice'],
      tags: ['a', 'b'],
    });
    expect(hits[0]._source).toEqual({ user: { name: 'alice' } });
  });

  it('records the index of rows without _id or _source for a non-aggregating query', () => {
    const { hits, indicesMissingSource } = buildSyntheticHits({
      results: [
        { _id: 'doc-1', _index: 'logs-nosource', 'host.name': 'a' },
        { _index: 'logs-noid', _source: { host: { name: 'b' } } },
        { _source: { host: { name: 'c' } } },
        { _id: 'doc-4', _index: 'logs-ok', _source: { host: { name: 'd' } } },
      ],
      isRuleAggregating: false,
      fieldColumnNames: noFields,
    });

    expect([...indicesMissingSource]).toEqual(['logs-nosource', 'logs-noid', 'unknown index']);
    expect(hits.map((hit) => hit._source)).toEqual([
      { 'host.name': 'a' },
      { host: { name: 'b' } },
      { host: { name: 'c' } },
      { host: { name: 'd' } },
    ]);
    expect(hits[1]._id).toBe('');
    expect(hits[0]._version).toBeUndefined();
  });

  it('does not record missing sources for an aggregating query', () => {
    const { hits, indicesMissingSource } = buildSyntheticHits({
      results: [{ 'host.name': 'a', count: 2 }],
      isRuleAggregating: true,
      fieldColumnNames: noFields,
    });

    expect(indicesMissingSource.size).toBe(0);
    expect(hits).toEqual([
      {
        _id: '',
        _index: '',
        _version: undefined,
        fields: { 'host.name': ['a'], count: [2] },
        _source: { 'host.name': 'a', count: 2 },
      },
    ]);
  });

  it('treats a _source cell that is not an object as missing', () => {
    const { hits, indicesMissingSource } = buildSyntheticHits({
      results: [{ _id: 'doc-1', _index: 'logs-1', _source: '{"a":1}', b: 2 }],
      isRuleAggregating: false,
      fieldColumnNames: noFields,
    });

    expect([...indicesMissingSource]).toEqual(['logs-1']);
    expect(hits[0]._source).toEqual({ b: 2 });
  });
});
