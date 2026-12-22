/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { huntForThreat } from './hunt_for_threat';
import type { HuntForThreatParams } from './types';

const scope: HuntForThreatParams['scope'] = {
  search_patterns: ['logs-*', 'filebeat-*', 'winlogbeat-*', '-*elastic-cloud-logs-*'],
  window: { from: '2026-08-19T00:00:00.000Z', to: '2026-09-18T00:00:00.000Z' },
  row_limit: 25,
};

const buildEsClient = (searchResponse: unknown): ElasticsearchClient =>
  ({
    search: jest.fn().mockResolvedValue(searchResponse),
  }) as unknown as ElasticsearchClient;

const emptySearchResponse = {
  hits: { total: { value: 0 }, hits: [] },
  aggregations: {
    per_index: { buckets: [] },
    affected_hosts: { buckets: [] },
    affected_users: { buckets: [] },
  },
};

describe('huntForThreat', () => {
  it('returns no_searchable_terms without querying ES when no IOC/technique maps to an ECS field', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'hash', value: 'too-short-to-map' }],
    });

    expect(result.status).toBe('no_searchable_terms');
    expect(result.has_confirmed_hit).toBe(false);
    expect(result.searched_ioc_count).toBe(0);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  describe('a value that normalises to nothing', () => {
    it.each([
      ['a whitespace-only technique', { techniques: [' '] }],
      ['a whitespace-only IOC value', { iocs: [{ type: 'ip' as const, value: '  ' }] }],
      [
        'a blank entry alongside no other searchable input',
        { iocs: [{ type: 'domain' as const, value: '' }], techniques: ['\t'] },
      ],
    ])(
      'reports no_searchable_terms for %s rather than a clean environment',
      async (_label, input) => {
        const esClient = buildEsClient(emptySearchResponse);

        const result = await huntForThreat(esClient, { scope, ...input });

        // A clause built from a blank value matches nothing but still counts towards the
        // guard, so without dropping it the run reads as searched-and-clean.
        expect(result.status).toBe('no_searchable_terms');
        expect(esClient.search).not.toHaveBeenCalled();
      }
    );

    it('drops the blank entry and still searches the real one', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, {
        scope,
        iocs: [
          { type: 'ip', value: ' ' },
          { type: 'ip', value: '10.0.0.1' },
        ],
        techniques: [' ', 't1078.004'],
      });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      const serialized = JSON.stringify(searchBody.query.bool.should);
      expect(serialized).toContain('10.0.0.1');
      expect(serialized).toContain('T1078.004');
      expect(serialized).not.toContain('" "');
      expect(serialized).not.toContain('""');
    });

    it('searches a padded value trimmed, not verbatim', async () => {
      // Testing the trimmed length and then searching the raw value is the whole bug: a
      // keyword `term` on `" example.com "` matches no document holding `example.com`, so
      // the run reports clean for a search that could not have matched.
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, { scope, iocs: [{ type: 'domain', value: ' example.com ' }] });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody.query.bool.should).toEqual(
        expect.arrayContaining([
          {
            term: {
              'dns.question.name': {
                value: 'example.com',
                case_insensitive: true,
                _name: 'ioc_0|dns.question.name',
              },
            },
          },
        ])
      );
      expect(JSON.stringify(searchBody.query)).not.toContain(' example.com ');
    });

    it('attributes a hit to the padded IOC once the value is trimmed', async () => {
      const esClient = buildEsClient({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _index: 'logs-aws.cloudtrail-default',
              _id: 'abc',
              _source: {
                '@timestamp': '2026-09-01T00:00:00.000Z',
                dns: { question: { name: 'example.com' } },
              },
            },
          ],
        },
        aggregations: {
          per_index: { buckets: [{ key: 'logs-aws.cloudtrail-default', doc_count: 1 }] },
          affected_hosts: { buckets: [] },
          affected_users: { buckets: [] },
        },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'domain', value: ' example.com ' }],
      });

      // Attribution compares against the same value the query used, so trimming at the
      // source keeps a found hit explainable.
      expect(result.hits[0].matched).toEqual({
        ioc: { type: 'domain', value: 'example.com' },
        field: 'dns.question.name',
        iocs: [{ type: 'domain', value: 'example.com', field: 'dns.question.name' }],
      });
      expect(result.has_confirmed_hit).toBe(true);
    });

    it('echoes only what it actually searched for', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [
          { type: 'ip', value: ' ' },
          { type: 'ip', value: '10.0.0.1' },
        ],
        techniques: [' ', 't1078.004'],
      });

      expect(result.resolved_iocs).toEqual([{ type: 'ip', value: '10.0.0.1' }]);
      expect(result.resolved_techniques).toEqual(['T1078.004']);
      expect(result.searched_iocs).toBe(1);
      expect(result.searched_techniques).toBe(1);
    });
  });

  it.each([
    ['the scope window', undefined, scope.window],
    [
      'an explicit time_range',
      { from: '2026-09-01T00:00:00.000Z', to: '2026-09-02T00:00:00.000Z' },
      { from: '2026-09-01T00:00:00.000Z', to: '2026-09-02T00:00:00.000Z' },
    ],
  ])(
    'bounds the search by %s with an exclusive upper bound, so a boundary event is not confirmed twice',
    async (_label, time_range, expected) => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
        time_range,
      });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody.query.bool.filter).toEqual([
        { range: { '@timestamp': { gte: expected.from, lt: expected.to } } },
      ]);
    }
  );

  it('returns no_environment_hits when the search finds nothing', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.status).toBe('no_environment_hits');
    expect(result.has_confirmed_hit).toBe(false);
    expect(result.counts.total_hits).toBe(0);
  });

  it('sets has_confirmed_hit when hits.total is greater than zero', async () => {
    const esClient = buildEsClient({
      hits: {
        total: { value: 1 },
        hits: [
          {
            _index: 'logs-aws.cloudtrail-default',
            _id: 'abc',
            _score: 1.2,
            _source: { '@timestamp': '2026-09-01T00:00:00.000Z', 'source.ip': '10.0.0.1' },
          },
        ],
      },
      aggregations: {
        per_index: { buckets: [{ key: 'logs-aws.cloudtrail-default', doc_count: 1 }] },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.status).toBe('environment_hits_found');
    expect(result.has_confirmed_hit).toBe(true);
    expect(result.hits).toHaveLength(1);
  });

  it('reports a hit for a techniques-only search that matches a document in a searched index', async () => {
    const esClient = buildEsClient({
      hits: {
        total: { value: 1 },
        hits: [
          {
            _index: 'logs-forwarded-alerts',
            _id: 'abc',
            _score: 1,
            _source: {
              '@timestamp': '2026-09-01T00:00:00.000Z',
              'kibana.alert.rule.threat.technique.id': ['T1078'],
            },
          },
        ],
      },
      aggregations: {
        per_index: { buckets: [{ key: 'logs-forwarded-alerts', doc_count: 1 }] },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, { scope, techniques: ['T1078'] });

    expect(result.status).toBe('environment_hits_found');
    expect(result.has_confirmed_hit).toBe(true);
    expect(result.searched_ioc_count).toBe(0);
  });

  it('counts no searched indicator when the only indicator is an unknown-length hash', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'hash', value: 'odd-length-hash' }],
      techniques: ['T1078.004'],
    });

    expect(result.status).toBe('no_environment_hits');
    expect(result.searched_ioc_count).toBe(0);
  });

  it('returns a slim hit with matched attribution and no source fields', async () => {
    const esClient = buildEsClient({
      hits: {
        total: { value: 1 },
        hits: [
          {
            _index: 'logs-aws.cloudtrail-default',
            _id: 'abc',
            _score: 1.2,
            _source: {
              '@timestamp': '2026-09-01T00:00:00.000Z',
              'source.ip': '10.0.0.1',
              'event.action': 'AssumeRole',
            },
          },
        ],
      },
      aggregations: {
        per_index: { buckets: [{ key: 'logs-aws.cloudtrail-default', doc_count: 1 }] },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.hits[0]).toEqual({
      id: 'abc',
      index: 'logs-aws.cloudtrail-default',
      timestamp: '2026-09-01T00:00:00.000Z',
      fields: {
        'event.action': 'AssumeRole',
        'source.ip': '10.0.0.1',
      },
      matched: {
        ioc: { type: 'ip', value: '10.0.0.1' },
        field: 'source.ip',
        iocs: [{ type: 'ip', value: '10.0.0.1', field: 'source.ip' }],
      },
    });
  });

  it('returns sample_event_summaries from source before hits are slimmed', async () => {
    const esClient = buildEsClient({
      hits: {
        total: { value: 1 },
        hits: [
          {
            _index: 'logs-aws.cloudtrail-default',
            _id: 'abc',
            _score: 1.2,
            _source: {
              '@timestamp': '2026-09-01T00:00:00.000Z',
              'source.ip': '10.0.0.1',
              'event.action': 'AssumeRole',
            },
          },
        ],
      },
      aggregations: {
        per_index: { buckets: [{ key: 'logs-aws.cloudtrail-default', doc_count: 1 }] },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.sample_event_summaries?.[0]).toContain('action=AssumeRole');
  });

  it('reports every per_index bucket as required with no confirming field', async () => {
    const esClient = buildEsClient({
      hits: {
        total: { value: 2 },
        hits: [],
      },
      aggregations: {
        per_index: {
          buckets: [
            { key: 'logs-aws.cloudtrail-default', doc_count: 1 },
            { key: 'logs-endpoint.events.process-default', doc_count: 1 },
          ],
        },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.per_index).toEqual([
      { index: 'logs-aws.cloudtrail-default', hit_count: 1, required: true },
      { index: 'logs-endpoint.events.process-default', hit_count: 1, required: true },
    ]);
    expect(result.per_index.every((entry) => !('confirming' in entry))).toBe(true);
  });

  it('reports a data-stream backing index under its concrete .ds- name', async () => {
    const backingIndex = '.ds-logs-aws.cloudtrail-default-2026.09.01-000001';
    const esClient = buildEsClient({
      hits: {
        total: { value: 1 },
        hits: [
          {
            _index: backingIndex,
            _id: 'abc',
            _score: 1.2,
            _source: { '@timestamp': '2026-09-01T00:00:00.000Z', 'source.ip': '10.0.0.1' },
          },
        ],
      },
      aggregations: {
        per_index: { buckets: [{ key: backingIndex, doc_count: 1 }] },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.per_index).toEqual([{ index: backingIndex, hit_count: 1, required: true }]);
    expect(result.has_confirmed_hit).toBe(true);
  });

  it('reports a beats-style .ds- backing index under its concrete name', async () => {
    const backingIndex = '.ds-winlogbeat-8.15.0-2026.09.01-000001';
    const esClient = buildEsClient({
      hits: {
        total: { value: 1 },
        hits: [
          {
            _index: backingIndex,
            _id: 'abc',
            _source: { '@timestamp': '2026-09-01T00:00:00.000Z', 'source.ip': '10.0.0.1' },
          },
        ],
      },
      aggregations: {
        per_index: { buckets: [{ key: backingIndex, doc_count: 1 }] },
        affected_hosts: { buckets: [] },
        affected_users: { buckets: [] },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.per_index).toEqual([{ index: backingIndex, hit_count: 1, required: true }]);
  });

  it('searches exactly scope.search_patterns, including exclusions, with ignore_unavailable', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    await huntForThreat(esClient, { scope, iocs: [{ type: 'ip', value: '10.0.0.1' }] });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: scope.search_patterns,
        ignore_unavailable: true,
        allow_no_indices: true,
        size: scope.row_limit,
      })
    );
    expect(scope.search_patterns).toContain('-*elastic-cloud-logs-*');
  });

  it('never calls esClient.count', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue(emptySearchResponse),
      count: jest.fn(),
    } as unknown as ElasticsearchClient;

    await huntForThreat(esClient, { scope, iocs: [{ type: 'ip', value: '10.0.0.1' }] });

    expect(esClient.count).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty list', []],
    ['exclusions only', ['-*elastic-cloud-logs-*', '-logs-elastic_agent*']],
    ['remote exclusions only', ['remote:-logs-elastic_agent*', '-other:*']],
  ])('returns scope_blocked without searching for %s', async (_label, search_patterns) => {
    const esClient = buildEsClient(emptySearchResponse);

    const result = await huntForThreat(esClient, {
      scope: { ...scope, search_patterns },
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.status).toBe('scope_blocked');
    expect(result.has_confirmed_hit).toBe(false);
    expect(result.searched_ioc_count).toBe(0);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('honors a caller-supplied time_range and size override', async () => {
    const esClient = buildEsClient(emptySearchResponse);
    const timeRange = { from: '2026-09-17T00:00:00.000Z', to: '2026-09-18T00:00:00.000Z' };

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
      time_range: timeRange,
      size: 100,
    });

    expect(result.time_range).toEqual(timeRange);
    expect(esClient.search).toHaveBeenCalledWith(expect.objectContaining({ size: 100 }));
  });

  it('counts no searched indicator for a techniques-only search', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    const result = await huntForThreat(esClient, { scope, techniques: ['T1078.004'] });

    expect(result.status).toBe('no_environment_hits');
    expect(result.searched_techniques).toBe(1);
    expect(result.searched_ioc_count).toBe(0);
  });

  it('maps technique IDs to both the technique.id and subtechnique.id terms clauses', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    await huntForThreat(esClient, { scope, techniques: ['T1078.004'] });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          bool: expect.objectContaining({
            should: expect.arrayContaining([
              { terms: { 'kibana.alert.rule.threat.technique.id': ['T1078.004'] } },
              { terms: { 'kibana.alert.rule.threat.technique.subtechnique.id': ['T1078.004'] } },
            ]),
          }),
        }),
      })
    );
  });

  it('upper-cases technique ids before the case-sensitive terms clauses, matching how attribution compares them', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    const result = await huntForThreat(esClient, { scope, techniques: [' t1078.004 '] });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          bool: expect.objectContaining({
            should: expect.arrayContaining([
              { terms: { 'kibana.alert.rule.threat.technique.id': ['T1078.004'] } },
            ]),
          }),
        }),
      })
    );
    expect(result.resolved_techniques).toEqual(['T1078.004']);
  });

  it('requests the stored threat key, not a path inside it, so alert hits carry their ATT&CK ids', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    await huntForThreat(esClient, { scope, techniques: ['T1078'] });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        _source: expect.arrayContaining(['kibana.alert.rule.threat', 'event.action']),
      })
    );
  });

  it('classifies affected_users buckets into users vs. services by majority non-human identity type', async () => {
    const esClient = buildEsClient({
      hits: { total: { value: 0 }, hits: [] },
      aggregations: {
        per_index: { buckets: [] },
        affected_hosts: { buckets: [] },
        affected_users: {
          buckets: [
            { key: 'dev-user', doc_count: 4, non_human_identity: { doc_count: 0 } },
            { key: 'escalated-role', doc_count: 6, non_human_identity: { doc_count: 6 } },
            // A stray non-human doc does not flip a mostly-human identity.
            { key: 'mixed-user', doc_count: 5, non_human_identity: { doc_count: 2 } },
            // No sub-aggregation at all (field unmapped for this source) stays a user.
            { key: 'legacy-service-account', doc_count: 2 },
          ],
        },
      },
    });

    const result = await huntForThreat(esClient, {
      scope,
      iocs: [{ type: 'ip', value: '10.0.0.1' }],
    });

    expect(result.affected_assets.users).toEqual([
      { name: 'dev-user', hit_count: 4 },
      { name: 'mixed-user', hit_count: 5 },
      { name: 'legacy-service-account', hit_count: 2 },
    ]);
    expect(result.affected_assets.services).toEqual([{ name: 'escalated-role', hit_count: 6 }]);
  });

  describe('affected assets with indicator matches', () => {
    const bucket = (key: string, count: number, indicatorMatches: number) => ({
      key,
      doc_count: count,
      indicator_matches: { doc_count: indicatorMatches },
    });
    const humanUser = (key: string, count: number) => ({
      key,
      doc_count: count,
      non_human_identity: { doc_count: 0 },
    });
    const indicatorAssets = (
      hosts: Array<{ key: string; doc_count: number }>,
      users: unknown[]
    ) => ({
      doc_count: 5,
      hosts: { buckets: hosts },
      users: { buckets: users },
    });
    const huntAssets = async (total: number, aggregations: Record<string, unknown>) => {
      const esClient = buildEsClient({
        hits: { total: { value: total }, hits: [] },
        aggregations: { per_index: { buckets: [] }, ...aggregations },
      });
      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
        techniques: ['T1543.002'],
      });
      return result.affected_assets;
    };

    it.each([
      {
        name: 'says which hosts and users were on a document that matched an indicator',
        total: 9,
        aggregations: {
          affected_hosts: { buckets: [bucket('web-host', 5, 2), bucket('build-host', 4, 0)] },
          affected_users: { buckets: [bucket('alice', 3, 3), bucket('bob', 1, 0)] },
        },
        expected: {
          hosts: [
            { name: 'web-host', hit_count: 5, indicator_hit_count: 2 },
            { name: 'build-host', hit_count: 4 },
          ],
          users: [
            { name: 'alice', hit_count: 3, indicator_hit_count: 3 },
            { name: 'bob', hit_count: 1 },
          ],
          services: [],
        },
      },
      {
        name: 'keeps a host, user and role that matched an indicator when busier ones fill the lists',
        total: 90,
        aggregations: {
          // Ranked by every hit, alerts that only carry a technique id included.
          affected_hosts: { buckets: [bucket('busy-host', 40, 0)] },
          affected_users: { buckets: [bucket('bob', 30, 0)] },
          indicator_assets: indicatorAssets(
            [{ key: 'db-host', doc_count: 2 }],
            [
              humanUser('alice', 2),
              { key: 'escalated-role', doc_count: 3, non_human_identity: { doc_count: 3 } },
            ]
          ),
        },
        expected: {
          hosts: [
            { name: 'busy-host', hit_count: 40 },
            { name: 'db-host', hit_count: 2, indicator_hit_count: 2 },
          ],
          users: [
            { name: 'bob', hit_count: 30 },
            { name: 'alice', hit_count: 2, indicator_hit_count: 2 },
          ],
          services: [{ name: 'escalated-role', hit_count: 3, indicator_hit_count: 3 }],
        },
      },
      {
        name: 'does not list an indicator host twice when it is already among the busiest',
        total: 5,
        aggregations: {
          affected_hosts: { buckets: [bucket('web-host', 5, 2)] },
          affected_users: { buckets: [] },
          indicator_assets: indicatorAssets([{ key: 'web-host', doc_count: 2 }], []),
        },
        expected: {
          hosts: [{ name: 'web-host', hit_count: 5, indicator_hit_count: 2 }],
          users: [],
          services: [],
        },
      },
      {
        name: 'takes the indicator count from the indicator matches when a listed host or user shows none',
        total: 12,
        aggregations: {
          // A shard that left the asset out of its top terms holds its only indicator match.
          affected_hosts: { buckets: [bucket('web-host', 9, 0)] },
          affected_users: { buckets: [bucket('alice', 7, 1)] },
          indicator_assets: indicatorAssets(
            [{ key: 'web-host', doc_count: 2 }],
            [humanUser('alice', 3)]
          ),
        },
        expected: {
          hosts: [{ name: 'web-host', hit_count: 9, indicator_hit_count: 2 }],
          users: [{ name: 'alice', hit_count: 7, indicator_hit_count: 3 }],
          services: [],
        },
      },
    ])('$name', async ({ total, aggregations, expected }) => {
      expect(await huntAssets(total, aggregations)).toEqual(expected);
    });

    it('asks for indicator matches per host and user with the indicator clauses alone', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'domain', value: 'updates.example.test' }],
        techniques: ['T1543.002'],
      });

      const [{ aggs }] = (esClient.search as jest.Mock).mock.calls[0];
      for (const filter of [
        aggs.indicator_assets.filter,
        aggs.affected_hosts.aggs.indicator_matches.filter,
        aggs.affected_users.aggs.indicator_matches.filter,
      ]) {
        expect(JSON.stringify(filter)).toContain('updates.example.test');
        expect(JSON.stringify(filter)).not.toContain('T1543.002');
      }
      expect(aggs.indicator_assets.aggs.hosts.terms.field).toBe('host.name');
      expect(aggs.indicator_assets.aggs.users.terms.field).toBe('user.name');
    });
  });

  it('counts non-human identities with match queries on the base field, so it works on keyword and dynamic text mappings alike', async () => {
    const esClient = buildEsClient(emptySearchResponse);

    await huntForThreat(esClient, { scope, iocs: [{ type: 'ip', value: '10.0.0.1' }] });

    const [{ aggs }] = (esClient.search as jest.Mock).mock.calls[0];
    expect(aggs.affected_users.aggs.non_human_identity).toEqual({
      filter: {
        bool: {
          should: expect.arrayContaining([
            { match: { 'aws.cloudtrail.user_identity.type': 'AssumedRole' } },
            { match: { 'aws.cloudtrail.user_identity.type': 'AWSService' } },
          ]),
          minimum_should_match: 1,
        },
      },
    });
    expect(JSON.stringify(aggs)).not.toContain('.keyword');
  });

  describe('hash IOC casing', () => {
    const UPPER_SHA256 = 'A'.repeat(64);

    it('folds an uppercase digest to lowercase, matching how integrations index it', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, { scope, iocs: [{ type: 'hash', value: UPPER_SHA256 }] });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody.query.bool.should).toEqual(
        expect.arrayContaining([
          {
            term: {
              'file.hash.sha256': {
                value: UPPER_SHA256.toLowerCase(),
                _name: 'ioc_0|file.hash.sha256',
              },
            },
          },
        ])
      );
      expect(JSON.stringify(searchBody.query)).not.toContain(UPPER_SHA256);
    });

    it('still attributes the hit when the report and the document disagree on case', async () => {
      const esClient = buildEsClient({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _index: 'logs-aws.cloudtrail-default',
              _id: 'abc',
              _source: {
                '@timestamp': '2026-09-01T00:00:00.000Z',
                file: { hash: { sha256: UPPER_SHA256.toLowerCase() } },
              },
            },
          ],
        },
        aggregations: {
          per_index: { buckets: [{ key: 'logs-aws.cloudtrail-default', doc_count: 1 }] },
          affected_hosts: { buckets: [] },
          affected_users: { buckets: [] },
        },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'hash', value: UPPER_SHA256 }],
      });

      // The echoed value stays as the caller wrote it; only the comparison folds.
      expect(result.hits[0].matched).toEqual({
        ioc: { type: 'hash', value: UPPER_SHA256 },
        field: 'file.hash.sha256',
        iocs: [{ type: 'hash', value: UPPER_SHA256, field: 'file.hash.sha256' }],
      });
    });
  });

  describe('domain IOC casing', () => {
    it('matches a domain case-insensitively, since DNS names are', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, { scope, iocs: [{ type: 'domain', value: 'Example.COM' }] });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      // Folding the report's value would not be enough: the document is just as
      // likely to be the side carrying the mixed case.
      expect(searchBody.query.bool.should).toEqual(
        expect.arrayContaining([
          {
            term: {
              'dns.question.name': {
                value: 'Example.COM',
                case_insensitive: true,
                _name: 'ioc_0|dns.question.name',
              },
            },
          },
        ])
      );
    });

    it('leaves a case-sensitive type on an object term clause without case_insensitive', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, { scope, iocs: [{ type: 'ip', value: '10.0.0.1' }] });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody.query.bool.should).toEqual(
        expect.arrayContaining([
          { term: { 'source.ip': { value: '10.0.0.1', _name: 'ioc_0|source.ip' } } },
        ])
      );
      expect(JSON.stringify(searchBody.query)).not.toContain('case_insensitive');
    });

    it('still attributes the hit when the report and the document disagree on case', async () => {
      const esClient = buildEsClient({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _index: 'logs-aws.cloudtrail-default',
              _id: 'abc',
              _source: {
                '@timestamp': '2026-09-01T00:00:00.000Z',
                dns: { question: { name: 'example.com' } },
              },
            },
          ],
        },
        aggregations: {
          per_index: { buckets: [{ key: 'logs-aws.cloudtrail-default', doc_count: 1 }] },
          affected_hosts: { buckets: [] },
          affected_users: { buckets: [] },
        },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'domain', value: 'Example.COM' }],
      });

      // A hit the search found but attribution cannot explain is worse than either
      // behaviour alone, so both sides fold.
      expect(result.hits[0].matched).toEqual({
        ioc: { type: 'domain', value: 'Example.COM' },
        field: 'dns.question.name',
        iocs: [{ type: 'domain', value: 'Example.COM', field: 'dns.question.name' }],
      });
    });
  });

  describe('the _source projection', () => {
    it.each([
      ['ip', '10.0.0.1', ['related.ip', 'kubernetes.audit.sourceIPs']],
      ['email', 'a@b.com', ['user.email', 'related.user']],
      ['domain', 'evil.test', ['dns.question.name', 'url.domain']],
      ['url', 'https://evil.test/a', ['url.original']],
      ['hash', 'f'.repeat(64), ['file.hash.sha256', 'process.hash.sha256']],
    ] as const)(
      'requests the %s fields it searches, so attribution can name the matching IOC',
      async (type, value, expectedFields) => {
        const esClient = buildEsClient(emptySearchResponse);

        await huntForThreat(esClient, { scope, iocs: [{ type, value }] });

        const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
        expect(searchBody._source).toEqual(expect.arrayContaining([...expectedFields]));
      }
    );

    it('keeps the display and evidence fields and skips hash-only IOC fields when hashes were not searched', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, { scope, iocs: [{ type: 'ip', value: '10.0.0.1' }] });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody._source).toEqual(
        expect.arrayContaining([
          '@timestamp',
          'kibana.alert.rule.threat',
          'process.name',
          'file.hash.sha256',
          'event.action',
        ])
      );
      // The evidence allowlist always projects `file.hash.sha256`; other hash slots stay scoped to hash hunts.
      expect(searchBody._source).not.toContain('process.hash.sha256');
      expect(searchBody._source).not.toContain('dll.hash.sha256');
    });
  });

  describe('an empty window', () => {
    it.each([
      ['reversed absolute dates', '2026-09-18T00:00:00.000Z', '2026-09-01T00:00:00.000Z'],
      ['reversed date math', 'now', 'now-30d'],
      ['an equal pair, since `to` is exclusive', 'now-1d', 'now-1d'],
    ])('rejects %s before searching', async (_label, from, to) => {
      const esClient = buildEsClient(emptySearchResponse);

      await expect(
        huntForThreat(esClient, {
          scope,
          iocs: [{ type: 'ip', value: '10.0.0.1' }],
          time_range: { from, to },
        })
      ).rejects.toThrow('Hunt window is empty');
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('accepts date math that resolves in order', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await expect(
        huntForThreat(esClient, {
          scope,
          iocs: [{ type: 'ip', value: '10.0.0.1' }],
          time_range: { from: 'now-30d', to: 'now' },
        })
      ).resolves.toEqual(expect.objectContaining({ status: 'no_environment_hits' }));
    });
  });

  describe('coverage gaps', () => {
    const buildPartialEsClient = (searchOverrides: Record<string, unknown>): ElasticsearchClient =>
      ({
        search: jest.fn().mockResolvedValue({ ...emptySearchResponse, ...searchOverrides }),
      }) as unknown as ElasticsearchClient;

    it('reports a timed-out scope search as a retryable gap instead of a quiet environment', async () => {
      const esClient = buildPartialEsClient({ timed_out: true });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
      });

      expect(result.status).toBe('no_environment_hits');
      expect(result.incomplete).toEqual([expect.objectContaining({ reason: 'search_partial' })]);
    });

    it('reports failed shards on the scope search as a retryable gap', async () => {
      const esClient = buildPartialEsClient({
        _shards: { total: 10, successful: 7, failed: 3, skipped: 0 },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
      });

      expect(result.incomplete).toEqual([
        expect.objectContaining({
          reason: 'search_partial',
          detail: expect.stringContaining('3 of 10'),
        }),
      ]);
    });

    it('reports zero shards answering as index_unavailable', async () => {
      const esClient = buildPartialEsClient({
        _shards: { total: 0, successful: 0, failed: 0, skipped: 0 },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
      });

      expect(result.has_confirmed_hit).toBe(false);
      expect(result.incomplete).toEqual([
        expect.objectContaining({
          reason: 'index_unavailable',
          detail: expect.stringContaining('No index backed the searched patterns'),
        }),
      ]);
    });

    it('omits `incomplete` entirely when every shard answered', async () => {
      const esClient = buildPartialEsClient({
        timed_out: false,
        _shards: { total: 10, successful: 10, failed: 0, skipped: 0 },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
      });

      expect(result.incomplete).toBeUndefined();
    });
  });

  describe('host origin', () => {
    const hostBucket = (
      name: string,
      indices: string[],
      sumOther = 0,
      /** `null` leaves the field out of the bucket. */
      docCountError: number | null = 0
    ): Record<string, unknown> => ({
      key: name,
      doc_count: indices.length + sumOther,
      ...(docCountError === null ? {} : { doc_count_error_upper_bound: docCountError }),
      by_index: {
        buckets: indices.map((key) => ({ key, doc_count: 1 })),
        sum_other_doc_count: sumOther,
      },
    });

    const huntWithHosts = async (hostBuckets: Array<Record<string, unknown>>) => {
      const esClient = buildEsClient({
        hits: { total: { value: 1 }, hits: [] },
        aggregations: {
          per_index: { buckets: [{ key: 'logs-endpoint.events-default', doc_count: 1 }] },
          affected_hosts: { buckets: hostBuckets },
          affected_users: { buckets: [] },
        },
      });
      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
      });
      return { esClient, hosts: result.affected_assets.hosts };
    };

    it('breaks each host down by `_index`', async () => {
      const { esClient } = await huntWithHosts([]);

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody.aggs.affected_hosts.terms).toEqual(
        expect.objectContaining({ field: 'host.name', show_term_doc_count_error: true })
      );
      expect(searchBody.aggs.affected_hosts.aggs.by_index).toEqual({
        terms: { field: '_index', size: 20 },
      });
    });

    it('leaves a remote-looking host unknown when a shard may have left it out', async () => {
      // A shard where the host was rare (possibly a local one) dropped it from its top terms,
      // and its `_index` breakdown with it, so the remote-only list proves nothing.
      const { hosts } = await huntWithHosts([hostBucket('web-1', ['cluster_b:logs-a'], 0, 10)]);

      expect(hosts).toEqual([{ name: 'web-1', hit_count: 1 }]);
    });

    it('leaves a remote-looking host unknown when the response reports no per-bucket error', async () => {
      const { hosts } = await huntWithHosts([hostBucket('web-1', ['cluster_b:logs-a'], 0, null)]);

      expect(hosts).toEqual([{ name: 'web-1', hit_count: 1 }]);
    });

    it('still marks a host local when a shard may have left it out', async () => {
      const { hosts } = await huntWithHosts([
        hostBucket('web-1', ['logs-endpoint.events-default'], 0, 10),
      ]);

      expect(hosts).toEqual([{ name: 'web-1', hit_count: 1, local: true, remote_clusters: [] }]);
    });

    it('marks a host seen on a local index as local, naming any remote cluster too', async () => {
      const { hosts } = await huntWithHosts([
        hostBucket('web-1', ['logs-endpoint.events-default', 'cluster_b:logs-endpoint.events-x']),
      ]);

      expect(hosts).toEqual([
        { name: 'web-1', hit_count: 2, local: true, remote_clusters: ['cluster_b'] },
      ]);
    });

    it('marks a host seen only on remote indices as remote, with its clusters', async () => {
      const { hosts } = await huntWithHosts([
        hostBucket('ubuntu', ['cluster_c:logs-a', 'cluster_b:logs-a']),
      ]);

      expect(hosts).toEqual([
        { name: 'ubuntu', hit_count: 2, local: false, remote_clusters: ['cluster_b', 'cluster_c'] },
      ]);
    });

    it('leaves a remote-looking host unknown when the `_index` breakdown was cut off', async () => {
      // The buckets past the cap could hold a local index, so "remote only" is not proven.
      const { hosts } = await huntWithHosts([hostBucket('ubuntu', ['cluster_b:logs-a'], 3)]);

      expect(hosts).toEqual([{ name: 'ubuntu', hit_count: 4 }]);
    });

    it('still marks a cut-off breakdown local once a local index is in it', async () => {
      const { hosts } = await huntWithHosts([
        hostBucket('web-1', ['logs-endpoint.events-default'], 3),
      ]);

      expect(hosts).toEqual([{ name: 'web-1', hit_count: 4, local: true, remote_clusters: [] }]);
    });

    it('leaves a host unknown when its breakdown is empty', async () => {
      const { hosts } = await huntWithHosts([
        { key: 'web-1', doc_count: 2, by_index: { buckets: [] } },
      ]);

      expect(hosts).toEqual([{ name: 'web-1', hit_count: 2 }]);
    });

    describe('a host listed only because it matched an indicator', () => {
      const huntWithIndicatorHosts = async (hostBuckets: Array<Record<string, unknown>>) => {
        const esClient = buildEsClient({
          hits: { total: { value: 1 }, hits: [] },
          aggregations: {
            per_index: { buckets: [] },
            affected_hosts: { buckets: [] },
            affected_users: { buckets: [] },
            indicator_assets: { hosts: { buckets: hostBuckets }, users: { buckets: [] } },
          },
        });
        const result = await huntForThreat(esClient, {
          scope,
          iocs: [{ type: 'ip', value: '10.0.0.1' }],
        });
        return { esClient, hosts: result.affected_assets.hosts };
      };

      it('breaks each one down by `_index` like the busiest hosts', async () => {
        const { esClient } = await huntWithIndicatorHosts([]);

        const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
        const { terms, aggs } = searchBody.aggs.indicator_assets.aggs.hosts;
        expect(terms).toEqual(
          expect.objectContaining({ field: 'host.name', show_term_doc_count_error: true })
        );
        expect(aggs.by_index).toEqual({ terms: { field: '_index', size: 20 } });
      });

      it('marks one seen only on remote indices as remote', async () => {
        const { hosts } = await huntWithIndicatorHosts([
          hostBucket('ubuntu', ['cluster_b:logs-a']),
        ]);

        expect(hosts).toEqual([
          {
            name: 'ubuntu',
            hit_count: 1,
            indicator_hit_count: 1,
            local: false,
            remote_clusters: ['cluster_b'],
          },
        ]);
      });

      it('leaves one unknown when its breakdown was cut off', async () => {
        const { hosts } = await huntWithIndicatorHosts([
          hostBucket('ubuntu', ['cluster_b:logs-a'], 3),
        ]);

        expect(hosts).toEqual([{ name: 'ubuntu', hit_count: 4, indicator_hit_count: 4 }]);
      });
    });

    it('leaves a host unknown when the response carries no breakdown', async () => {
      const { hosts } = await huntWithHosts([{ key: 'web-1', doc_count: 2 }]);

      expect(hosts).toEqual([{ name: 'web-1', hit_count: 2 }]);
    });
  });

  describe('named IOC clauses and per_ioc filters', () => {
    it('names one object-form clause per IOC field as ioc_<i>|<field>', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, {
        scope,
        iocs: [
          { type: 'ip', value: '10.0.0.1' },
          { type: 'domain', value: 'evil.test' },
        ],
      });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      expect(searchBody.query.bool.should).toEqual(
        expect.arrayContaining([
          { term: { 'source.ip': { value: '10.0.0.1', _name: 'ioc_0|source.ip' } } },
          { term: { 'destination.ip': { value: '10.0.0.1', _name: 'ioc_0|destination.ip' } } },
          {
            term: {
              'dns.question.name': {
                value: 'evil.test',
                case_insensitive: true,
                _name: 'ioc_1|dns.question.name',
              },
            },
          },
        ])
      );
    });

    it('adds one filters agg entry per searchable IOC with the four sub-aggs', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      await huntForThreat(esClient, {
        scope,
        iocs: [
          { type: 'ip', value: '10.0.0.1' },
          { type: 'domain', value: 'evil.test' },
        ],
      });

      const [{ aggs }] = (esClient.search as jest.Mock).mock.calls[0];
      expect(aggs.per_ioc.filters.filters).toEqual(
        expect.objectContaining({
          ioc_0: {
            bool: {
              should: expect.arrayContaining([
                { term: { 'source.ip': { value: '10.0.0.1', _name: 'ioc_0|source.ip' } } },
              ]),
              minimum_should_match: 1,
            },
          },
          ioc_1: {
            bool: {
              should: expect.arrayContaining([
                {
                  term: {
                    'dns.question.name': {
                      value: 'evil.test',
                      case_insensitive: true,
                      _name: 'ioc_1|dns.question.name',
                    },
                  },
                },
              ]),
              minimum_should_match: 1,
            },
          },
        })
      );
      expect(aggs.per_ioc.aggs).toEqual({
        host_count: { cardinality: { field: 'host.name' } },
        user_count: { cardinality: { field: 'user.name' } },
        first_seen: { min: { field: '@timestamp', format: 'strict_date_optional_time' } },
        last_seen: { max: { field: '@timestamp', format: 'strict_date_optional_time' } },
      });
    });

    it('excludes unknown-length hashes, collapses duplicates, and sets searched_ioc_count', async () => {
      const esClient = buildEsClient(emptySearchResponse);

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [
          { type: 'ip', value: '10.0.0.1' },
          { type: 'ip', value: '10.0.0.1' },
          { type: 'hash', value: 'too-short' },
          { type: 'IP' as 'ip', value: '10.0.0.1' },
        ],
      });

      const [[searchBody]] = (esClient.search as jest.Mock).mock.calls;
      const named = JSON.stringify(searchBody.query.bool.should);
      expect(named).toContain('ioc_0|source.ip');
      expect(named).not.toContain('ioc_1|');
      expect(named).not.toContain('too-short');
      expect(result.searched_ioc_count).toBe(1);
      // resolved_iocs still echoes every non-blank trimmed input, including the short hash.
      expect(result.resolved_iocs).toEqual([
        { type: 'ip', value: '10.0.0.1' },
        { type: 'ip', value: '10.0.0.1' },
        { type: 'hash', value: 'too-short' },
        { type: 'IP', value: '10.0.0.1' },
      ]);
    });

    it('maps non-zero per_ioc buckets count-descending with the observed field, host_count, and time span', async () => {
      const esClient = buildEsClient({
        hits: { total: { value: 100 }, hits: [] },
        aggregations: {
          per_index: { buckets: [] },
          affected_hosts: { buckets: [] },
          affected_users: { buckets: [] },
          per_ioc: {
            buckets: {
              ioc_0: {
                doc_count: 10,
                host_count: { value: 2 },
                user_count: { value: 1 },
                first_seen: { value: 1, value_as_string: '2026-09-01T00:00:00.000Z' },
                last_seen: { value: 2, value_as_string: '2026-09-02T00:00:00.000Z' },
              },
              ioc_1: {
                doc_count: 50,
                host_count: { value: 4 },
                user_count: { value: 3 },
                first_seen: { value: 1, value_as_string: '2026-09-01T12:00:00.000Z' },
                last_seen: { value: 2, value_as_string: '2026-09-03T00:00:00.000Z' },
              },
              ioc_2: { doc_count: 0 },
            },
          },
          // The ip matched only on destination.ip; the domain hit two fields, the second
          // more often. Neither is the first searched field.
          per_clause: {
            buckets: {
              'ioc_0|source.ip': { doc_count: 0 },
              'ioc_0|destination.ip': { doc_count: 10 },
              'ioc_1|dns.question.name': { doc_count: 20 },
              'ioc_1|destination.domain': { doc_count: 30 },
            },
          },
        },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [
          { type: 'ip', value: '10.0.0.1' },
          { type: 'domain', value: 'evil.test' },
          { type: 'url', value: 'https://evil.test/a' },
        ],
      });

      const [{ aggs }] = (esClient.search as jest.Mock).mock.calls[0];
      expect(aggs.per_clause.filters.filters['ioc_0|destination.ip']).toEqual({
        term: { 'destination.ip': { value: '10.0.0.1', _name: 'ioc_0|destination.ip' } },
      });
      expect(result.per_ioc).toEqual([
        {
          type: 'domain',
          value: 'evil.test',
          field: 'destination.domain',
          count: 50,
          host_count: 4,
          user_count: 3,
          first_seen: '2026-09-01T12:00:00.000Z',
          last_seen: '2026-09-03T00:00:00.000Z',
        },
        {
          type: 'ip',
          value: '10.0.0.1',
          field: 'destination.ip',
          count: 10,
          host_count: 2,
          user_count: 1,
          first_seen: '2026-09-01T00:00:00.000Z',
          last_seen: '2026-09-02T00:00:00.000Z',
        },
      ]);
      expect(result.searched_ioc_count).toBe(3);
      expect(result.per_ioc_truncated).toBeUndefined();
    });

    it('attributes from matched_queries when ES returns them', async () => {
      const esClient = buildEsClient({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _index: 'logs-endpoint.events.network-default',
              _id: 'evt-1',
              matched_queries: ['ioc_0|destination.ip'],
              _source: {
                '@timestamp': '2026-09-01T00:00:00.000Z',
                'destination.ip': '10.0.0.1',
                'source.ip': '10.0.0.1',
                'process.name': 'curl',
                'host.name': 'host-a',
              },
            },
          ],
        },
        aggregations: {
          per_index: { buckets: [] },
          affected_hosts: { buckets: [] },
          affected_users: { buckets: [] },
          per_ioc: {
            buckets: {
              ioc_0: {
                doc_count: 1,
                host_count: { value: 1 },
                user_count: { value: 0 },
                first_seen: { value: 1, value_as_string: '2026-09-01T00:00:00.000Z' },
                last_seen: { value: 1, value_as_string: '2026-09-01T00:00:00.000Z' },
              },
            },
          },
        },
      });

      const result = await huntForThreat(esClient, {
        scope,
        iocs: [{ type: 'ip', value: '10.0.0.1' }],
      });

      expect(result.hits[0]).toEqual(
        expect.objectContaining({
          host: 'host-a',
          fields: expect.objectContaining({
            'process.name': 'curl',
            'destination.ip': '10.0.0.1',
            'source.ip': '10.0.0.1',
          }),
          matched: {
            ioc: { type: 'ip', value: '10.0.0.1' },
            field: 'destination.ip',
            iocs: [{ type: 'ip', value: '10.0.0.1', field: 'destination.ip' }],
          },
        })
      );
    });
  });
});
