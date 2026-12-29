/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loadReportHuntContext } from './load_report_context';
import {
  CURRENT_TECHNOLOGY_GATE_VERSION,
  TECHNOLOGY_GATE_SKIP_TTL_DAYS,
} from './technology_gate_version';

const respond = (hits: unknown[]): SearchResponse<unknown, unknown> =>
  ({
    took: 0,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    hits: { hits, total: { value: hits.length, relation: 'eq' } },
  }) as unknown as SearchResponse<unknown, unknown>;

const reportHit = {
  _index: '.kibana-threat-reports',
  _id: 'rpt-1',
  _source: {
    content: { body_text: 'AssumeRole into OrgAdminBoundary from a rarely used identity.' },
    extracted: {
      iocs: [
        { type: 'ip', value: '192.0.2.30' },
        { type: 'user', value: 'dev-user' },
        { type: 'hash', value: 'a'.repeat(64) },
        { type: 'email' },
      ],
      ttps: { techniques: ['T1078.004', 'T1098.001'] },
    },
  },
};

describe('loadReportHuntContext', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(respond([reportHit]));
  });

  it('keeps only the IOC kinds Tier 1 can search, with just type and value', async () => {
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context?.iocs).toEqual([
      { type: 'ip', value: '192.0.2.30' },
      { type: 'hash', value: 'a'.repeat(64) },
    ]);
  });

  describe('adjudication eligibility', () => {
    const withIocs = (
      iocs: Array<{
        type?: string;
        value?: string;
        tier?: unknown;
        deferred_unreviewed?: unknown;
      }>
    ) =>
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: { ...reportHit._source.extracted, iocs },
          },
        },
      ]);

    it('keeps IOCs with no tier (never adjudicated)', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'ip', value: '192.0.2.30' },
          { type: 'domain', value: 'evil.example', tier: 'discriminating' },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toEqual([
        { type: 'ip', value: '192.0.2.30' },
        { type: 'domain', value: 'evil.example' },
      ]);
      expect(context?.excluded_iocs).toBeUndefined();
    });

    it('drops reference, denied, and deferred IOCs from iocs and reports reference and deferred on excluded_iocs', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'hash', value: 'a'.repeat(64), tier: 'discriminating' },
          { type: 'ip', value: '169.254.169.254', tier: 'reference' },
          { type: 'domain', value: 'process.name', tier: 'denied' },
          {
            type: 'url',
            value: 'https://pending.example/',
            tier: 'discriminating',
            deferred_unreviewed: true,
          },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toEqual([{ type: 'hash', value: 'a'.repeat(64) }]);
      expect(context?.excluded_iocs).toEqual({
        count: 2,
        values: [
          { type: 'ip', value: '169.254.169.254' },
          { type: 'url', value: 'https://pending.example/' },
        ],
      });
    });

    it('drops non-routable IPs by value even when a legacy doc has no tier or a promotable tier', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'ip', value: '203.0.113.10', tier: 'discriminating' },
          { type: 'ip', value: '127.0.0.1' },
          { type: 'ip', value: '10.0.0.5', tier: 'uncertain' },
          { type: 'ip', value: '::1', tier: 'contextual' },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toEqual([{ type: 'ip', value: '203.0.113.10' }]);
      expect(context?.excluded_iocs).toEqual({
        count: 3,
        values: [
          { type: 'ip', value: '127.0.0.1' },
          { type: 'ip', value: '10.0.0.5' },
          { type: 'ip', value: '::1' },
        ],
      });
    });

    it('keeps denied code-shaped tokens off the denylist so Tier 2 may still filter on them', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'hash', value: 'a'.repeat(64), tier: 'discriminating' },
          { type: 'domain', value: 'install.sh', tier: 'denied' },
          { type: 'domain', value: 'loader.py', tier: 'denied' },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toEqual([{ type: 'hash', value: 'a'.repeat(64) }]);
      expect(context?.excluded_iocs).toBeUndefined();
    });

    it.each([
      ['an IOC no model has reviewed yet', { deferred_unreviewed: true }, true],
      [
        'a CIDR no model has reviewed yet',
        { type: 'cidr', value: '198.51.100.0/24', deferred_unreviewed: true },
        true,
      ],
      ['an IOC a model rejected', { tier: 'reference' }, false],
    ])('reports has_deferred_iocs for %s', async (_label, flags, expected) => {
      esClient.search.mockResolvedValue(
        withIocs([{ type: 'domain', value: 'pending.example', ...flags }])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.has_deferred_iocs).toBe(expected);
    });

    it('deduplicates excluded IOCs and skips values also present as eligible', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'ip', value: '192.0.2.30', tier: 'discriminating' },
          { type: 'ip', value: '192.0.2.30', tier: 'reference' },
          { type: 'domain', value: 'noise.example', tier: 'reference', deferred_unreviewed: true },
          { type: 'domain', value: 'noise.example', tier: 'reference' },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toEqual([{ type: 'ip', value: '192.0.2.30' }]);
      expect(context?.excluded_iocs).toEqual({
        count: 1,
        values: [{ type: 'domain', value: 'noise.example' }],
      });
    });

    it('counts an overlength excluded value in count but omits it from values', async () => {
      const longUrl = 'https://example.test/' + 'a'.repeat(2048);
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'ip', value: '192.0.2.30', tier: 'discriminating' },
          { type: 'url', value: longUrl, tier: 'reference' },
          { type: 'domain', value: 'noise.example', tier: 'reference' },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.excluded_iocs).toEqual({
        count: 2,
        values: [{ type: 'domain', value: 'noise.example' }],
      });
    });

    it('carries every excluded value past the hunt IOC cap so none escapes the denylist', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          { type: 'hash', value: 'a'.repeat(64), tier: 'discriminating' },
          ...Array.from({ length: 150 }, (_, i) => ({
            type: 'ip',
            value: `203.0.${Math.floor(i / 256)}.${i % 256}`,
            tier: 'reference',
          })),
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toEqual([{ type: 'hash', value: 'a'.repeat(64) }]);
      expect(context?.excluded_iocs?.count).toBe(150);
      expect(context?.excluded_iocs?.values).toHaveLength(150);
      expect(context?.excluded_iocs?.values[149]).toEqual({ type: 'ip', value: '203.0.0.149' });
    });

    it('does not change truncated accounting when IOCs are excluded by adjudication', async () => {
      esClient.search.mockResolvedValue(
        withIocs([
          ...Array.from({ length: 100 }, (_, i) => ({
            type: 'ip',
            value: `203.0.${Math.floor(i / 256)}.${i % 256}`,
            tier: 'discriminating',
          })),
          { type: 'domain', value: 'noise.example', tier: 'reference' },
          { type: 'ip', value: '203.0.113.200', tier: 'discriminating' },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.iocs).toHaveLength(100);
      expect(context?.excluded_iocs).toEqual({
        count: 1,
        values: [{ type: 'domain', value: 'noise.example' }],
      });
      expect(context?.truncated).toEqual({ iocs: { kept: 100, dropped: 1 } });
    });
  });

  it("carries the report's techniques", async () => {
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context?.techniques).toEqual(['T1078.004', 'T1098.001']);
  });

  it("carries the report's body text for Tier 2", async () => {
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context?.text).toEqual(expect.stringContaining('AssumeRole'));
  });

  it('carries the descriptive facts the Investigation narratives cite', async () => {
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            content: {
              ...reportHit._source.content,
              title: 'CloudTrail retrospective',
              published_at: '2026-09-02T17:51:57.050Z',
            },
            source: { name: 'AWS IAM privilege escalation feed' },
            severity: { level: 'medium', score: 40 },
          },
        },
      ])
    );
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context).toEqual(
      expect.objectContaining({
        title: 'CloudTrail retrospective',
        source_name: 'AWS IAM privilege escalation feed',
        published_at: '2026-09-02T17:51:57.050Z',
        severity: 'medium',
      })
    );
  });

  it('asks the index for the publication date', async () => {
    await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;
    expect(source).toContain('content.published_at');
    expect(source).not.toContain('@timestamp');
  });

  it.each([
    ['is absent', undefined],
    ['is empty', ''],
  ])(
    'does not report ingest time as the publication date when content.published_at %s',
    async (_label, publishedAt) => {
      esClient.search.mockResolvedValue(
        respond([
          {
            ...reportHit,
            _source: {
              ...reportHit._source,
              '@timestamp': '2026-10-20T00:00:00.000Z',
              content: { ...reportHit._source.content, published_at: publishedAt },
            },
          },
        ])
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context).not.toHaveProperty('published_at');
    }
  );

  it('omits descriptive facts the report does not carry instead of writing empty strings', async () => {
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context).not.toHaveProperty('title');
    expect(context).not.toHaveProperty('source_name');
    expect(context).not.toHaveProperty('published_at');
    expect(context).not.toHaveProperty('severity');
  });

  it('clamps body text to the Tier 2 request maxLength', async () => {
    const oversized = 'x'.repeat(200_001);
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            content: { body_text: oversized },
          },
        },
      ])
    );
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context?.text).toHaveLength(200_000);
  });

  it('clamps IOC and technique counts to the request-schema maxItems', async () => {
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: {
              iocs: Array.from({ length: 150 }, (_, i) => ({
                type: 'ip',
                value: `203.0.${Math.floor(i / 256)}.${i % 256}`,
              })),
              ttps: { techniques: Array.from({ length: 150 }, (_, i) => `T${1000 + i}`) },
            },
          },
        },
      ])
    );
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context?.iocs).toHaveLength(100);
    expect(context?.techniques).toHaveLength(100);
  });

  describe('reporting what the bounds dropped', () => {
    it('names the IOCs and techniques it could not carry', async () => {
      // Clamping silently is the failure mode: an IOC at position 101 reads exactly
      // like one that was searched and found nothing, so the run reports a clean
      // environment and the caller retires the report as hunted.
      esClient.search.mockResolvedValue(
        respond([
          {
            ...reportHit,
            _source: {
              ...reportHit._source,
              extracted: {
                iocs: Array.from({ length: 150 }, (_, i) => ({
                  type: 'ip',
                  value: `203.0.${Math.floor(i / 256)}.${i % 256}`,
                })),
                ttps: { techniques: Array.from({ length: 130 }, (_, i) => `T${1000 + i}`) },
              },
            },
          },
        ])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.truncated).toEqual({
        iocs: { kept: 100, dropped: 50 },
        techniques: { kept: 100, dropped: 30 },
      });
    });

    it('names the report text it could not carry', async () => {
      esClient.search.mockResolvedValue(
        respond([
          {
            ...reportHit,
            _source: { ...reportHit._source, content: { body_text: 'x'.repeat(200_050) } },
          },
        ])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.truncated).toEqual({ text: { kept: 200_000, dropped: 50 } });
    });

    it('does not count an IOC kind Tier 1 cannot map as dropped coverage', async () => {
      // `user` IOCs are dropped by design, not by the bound, so counting them would
      // report a gap on every report carrying one.
      esClient.search.mockResolvedValue(
        respond([
          {
            ...reportHit,
            _source: {
              ...reportHit._source,
              extracted: {
                iocs: [
                  ...Array.from({ length: 100 }, (_, i) => ({
                    type: 'ip',
                    value: `203.0.${Math.floor(i / 256)}.${i % 256}`,
                  })),
                  { type: 'user', value: 'dev-user' },
                ],
                ttps: { techniques: ['T1078.004'] },
              },
            },
          },
        ])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.iocs).toHaveLength(100);
      expect(context?.truncated).toBeUndefined();
    });

    it('omits the signal entirely when the whole report fitted', async () => {
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.truncated).toBeUndefined();
    });
  });

  it('counts a supported IOC value that is too long as lost coverage', async () => {
    // The value-length bound and the unmappable-kind filter used to be one predicate, so an
    // overlength URL was discarded before the count was taken: a report with one short IOC
    // and one long one finished `complete` with the long one never hunted.
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: {
              iocs: [
                { type: 'url', value: 'https://example.test/' + 'a'.repeat(2048) },
                { type: 'ip', value: '192.0.2.30' },
              ],
              ttps: { techniques: ['T1078.004'] },
            },
          },
        },
      ])
    );

    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    expect(context?.iocs).toEqual([{ type: 'ip', value: '192.0.2.30' }]);
    expect(context?.truncated).toEqual({ iocs: { kept: 1, dropped: 0, oversized: 1 } });
  });

  it('does not count an overlength technique id as lost coverage', async () => {
    // A real ATT&CK id is a third of the 32-character bound, so a longer string is malformed
    // input rather than coverage lost, and reporting a gap for it would cry wolf.
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: {
              iocs: [{ type: 'ip', value: '192.0.2.30' }],
              ttps: { techniques: ['T1078.004', 'T'.repeat(33), 42] },
            },
          },
        },
      ])
    );

    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    expect(context?.techniques).toEqual(['T1078.004']);
    expect(context?.truncated).toBeUndefined();
  });

  it('reports both limits when a report hits the count bound and carries a long value', async () => {
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: {
              iocs: [
                ...Array.from({ length: 102 }, (_, i) => ({
                  type: 'ip',
                  value: `203.0.${Math.floor(i / 256)}.${i % 256}`,
                })),
                { type: 'url', value: 'https://example.test/' + 'a'.repeat(2048) },
              ],
              ttps: { techniques: ['T1078.004'] },
            },
          },
        },
      ])
    );

    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    expect(context?.truncated).toEqual({ iocs: { kept: 100, dropped: 2, oversized: 1 } });
  });

  it('does not count a blank IOC value, which is not coverage either way', async () => {
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: {
              iocs: [
                { type: 'ip', value: ' ' },
                { type: 'ip', value: '192.0.2.30' },
              ],
              ttps: { techniques: ['T1078.004'] },
            },
          },
        },
      ])
    );

    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    expect(context?.iocs).toEqual([{ type: 'ip', value: '192.0.2.30' }]);
    expect(context?.truncated).toBeUndefined();
  });

  it('drops IOC values and technique ids longer than the request schema allows', async () => {
    esClient.search.mockResolvedValue(
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: {
              iocs: [
                { type: 'url', value: 'https://example.test/' + 'a'.repeat(2048) },
                { type: 'ip', value: '192.0.2.30' },
              ],
              ttps: { techniques: ['T1078.004', 'T'.repeat(33), 42] },
            },
          },
        },
      ])
    );
    const context = await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    expect(context?.iocs).toEqual([{ type: 'ip', value: '192.0.2.30' }]);
    expect(context?.techniques).toEqual(['T1078.004']);
  });

  describe('the KEV-shaped vendor and product', () => {
    const withVulnerability = (vulnerability: unknown) =>
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: { ...reportHit._source.extracted, vulnerability },
          },
        },
      ]);

    it('carries them when the report names them', async () => {
      esClient.search.mockResolvedValue(
        withVulnerability({ vendor: 'Fortinet', product: 'FortiOS' })
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.vendor).toBe('Fortinet');
      expect(context?.product).toBe('FortiOS');
    });

    it('asks the index for them', async () => {
      await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
      const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;
      expect(source).toEqual(
        expect.arrayContaining([
          'extracted.vulnerability.vendor',
          'extracted.vulnerability.product',
        ])
      );
    });

    it('leaves them unset when the report has none', async () => {
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context).not.toHaveProperty('vendor');
      expect(context).not.toHaveProperty('product');
    });

    it('ignores a value that is not a non-empty string', async () => {
      esClient.search.mockResolvedValue(withVulnerability({ vendor: 42, product: '' }));
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context).not.toHaveProperty('vendor');
      expect(context).not.toHaveProperty('product');
    });

    it('ignores a whitespace-only label and trims the rest', async () => {
      esClient.search.mockResolvedValue(withVulnerability({ vendor: '   ', product: ' Okta ' }));
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context).not.toHaveProperty('vendor');
      expect(context?.product).toBe('Okta');
    });

    it('clamps an overlong label', async () => {
      esClient.search.mockResolvedValue(
        withVulnerability({ vendor: 'v'.repeat(300), product: 'p'.repeat(257) })
      );
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.vendor).toHaveLength(256);
      expect(context?.product).toHaveLength(256);
    });
  });

  describe('whether extraction has finished', () => {
    const withMethod = (lineage?: unknown) =>
      respond([
        { ...reportHit, _source: { ...reportHit._source, ...(lineage ? { lineage } : {}) } },
      ]);

    it('asks the index for the extraction method', async () => {
      await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          _source: expect.arrayContaining(['lineage.extraction_method']),
        })
      );
    });

    it.each([
      ['absent', undefined],
      ['blank', { extraction_method: '   ' }],
      ['pending', { extraction_method: 'pending' }],
      ['padded pending', { extraction_method: ' pending ' }],
    ])('is pending when the method is %s', async (_label, lineage) => {
      esClient.search.mockResolvedValue(withMethod(lineage));
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.extraction_pending).toBe(true);
    });

    it.each([
      'enrich_workflow',
      'workflow_v4',
      'enrich_workflow_rejected',
      'workflow_v4_rejected',
      'kev',
      'text_indicator_list',
    ])('is not pending when the method is %s', async (extraction_method) => {
      esClient.search.mockResolvedValue(withMethod({ extraction_method }));
      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });
      expect(context?.extraction_pending).toBe(false);
    });
  });

  it('scopes the lookup to the acting space', async () => {
    await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
    const query = (esClient.search as unknown as jest.Mock).mock.calls[0][0].query;
    expect(query.bool.filter[0]).toEqual({
      terms: { space_id: expect.arrayContaining(['hunt-a']) },
    });
  });

  it('returns null when the report is not visible in the space', async () => {
    esClient.search.mockResolvedValue(respond([]));
    await expect(
      loadReportHuntContext({ esClient, spaceId: 'hunt-b', reportId: 'rpt-1' })
    ).resolves.toBeNull();
  });
  describe('the coverage ledger from earlier hunts', () => {
    const withEvidence = (evidence: unknown) =>
      respond([{ ...reportHit, _source: { ...reportHit._source, evidence } }]);

    it('carries the techniques this space already searched', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([{ space_id: 'hunt-a', hunted_technique_ids: ['T1078.004', 'T1098.001'] }])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.already_searched_technique_ids).toEqual(['T1078.004', 'T1098.001']);
    });

    it("never reads another space's ledger", async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          { space_id: 'hunt-b', hunted_technique_ids: ['T1078.004'] },
          { space_id: 'hunt-a', hunted_technique_ids: ['T1098.001'] },
        ])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.already_searched_technique_ids).toEqual(['T1098.001']);
    });

    it('is empty when the report has no evidence or no ledger in this space', async () => {
      const read = () => loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

      expect((await read())?.already_searched_technique_ids).toEqual([]);

      esClient.search.mockResolvedValue(withEvidence([{ space_id: 'hunt-a' }]));
      expect((await read())?.already_searched_technique_ids).toEqual([]);
    });

    it('drops ledger entries that are not valid technique ids', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          { space_id: 'hunt-a', hunted_technique_ids: ['T1078.004', '', 'T'.repeat(33)] },
        ])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.already_searched_technique_ids).toEqual(['T1078.004']);
    });

    it('carries the techniques this space still owes, and only its own', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          { space_id: 'hunt-b', pending_technique_ids: ['T1078.004'] },
          { space_id: 'hunt-a', pending_technique_ids: ['T1098.001', '', 'T'.repeat(33)] },
        ])
      );

      const context = await loadReportHuntContext({
        esClient,
        spaceId: 'hunt-a',
        reportId: 'rpt-1',
      });

      expect(context?.pending_technique_ids).toEqual(['T1098.001']);
    });

    it('has no pending techniques when the report records none', async () => {
      expect(
        (await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' }))
          ?.pending_technique_ids
      ).toEqual([]);
    });

    it('asks the index for the ledger fields', async () => {
      await loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });
      const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;

      expect(source).toEqual(
        expect.arrayContaining([
          'evidence.space_id',
          'evidence.hunted_technique_ids',
          'evidence.pending_technique_ids',
        ])
      );
    });
  });

  describe('the technologies the report is about', () => {
    const withExtracted = (extracted: Record<string, unknown>) =>
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: { ...reportHit._source.extracted, ...extracted },
          },
        },
      ]);
    const load = () => loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    it('reads a missing field as not assessed', async () => {
      expect((await load())?.technologies).toEqual({ status: 'not_assessed' });
    });

    it('reads an empty list as assessed with none named', async () => {
      esClient.search.mockResolvedValue(withExtracted({ technologies: [] }));
      expect((await load())?.technologies).toEqual({ status: 'none_named' });
    });

    it('reads a device-only list as named and device only', async () => {
      esClient.search.mockResolvedValue(
        withExtracted({
          technologies: [
            { vendor: 'Siemens', product: 'RUGGEDCOM APE1808', kind: 'ot_ics_device' },
          ],
        })
      );
      expect((await load())?.technologies).toEqual({
        status: 'named',
        label: 'Siemens RUGGEDCOM APE1808',
        deviceOnly: true,
        hasNetworkAppliance: false,
        entries: [{ vendor: 'Siemens', product: 'RUGGEDCOM APE1808' }],
      });
    });

    it('reads a list written under a technologies_version it does not know as not assessed', async () => {
      esClient.search.mockResolvedValue(
        withExtracted({
          technologies: [
            { vendor: 'Siemens', product: 'RUGGEDCOM APE1808', kind: 'ot_ics_device' },
          ],
          technologies_version: 2,
        })
      );
      expect((await load())?.technologies).toEqual({ status: 'not_assessed' });
    });

    it('reads a list with an os entry beside the device as not device only', async () => {
      esClient.search.mockResolvedValue(
        withExtracted({
          technologies: [
            { vendor: 'Siemens', product: 'RUGGEDCOM APE1808', kind: 'ot_ics_device' },
            { vendor: 'Palo Alto', product: 'PAN-OS', kind: 'os' },
          ],
        })
      );
      expect((await load())?.technologies).toEqual(
        expect.objectContaining({ status: 'named', deviceOnly: false })
      );
    });

    it('asks the index for the field', async () => {
      await load();
      const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;
      expect(source).toEqual(
        expect.arrayContaining(['extracted.technologies', 'extracted.technologies_version'])
      );
    });
  });

  describe('the behaviors enrich found', () => {
    const withExtracted = (fields: Record<string, unknown>) =>
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: { ...reportHit._source.extracted, ...fields },
          },
        },
      ]);
    const withBehaviors = (behaviors: unknown) => withExtracted({ behaviors });
    const load = () => loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    it('has no technique when the report has no behaviors', async () => {
      expect((await load())?.has_technique_behaviors).toBe(false);
    });

    it.each([
      ['the list is empty', []],
      ['the field is null', null],
    ])('has no technique when %s', async (_label, behaviors) => {
      esClient.search.mockResolvedValue(withBehaviors(behaviors));
      expect((await load())?.has_technique_behaviors).toBe(false);
    });

    it.each([
      ['an ATT&CK technique id', 'T1021.001', true],
      ['an empty technique id, which enrich stores for a behavior it could not map', '', false],
      ['a technique id that is not ATT&CK', 'CVE-2026-1', false],
    ])('reads whether a behavior with %s is mapped', async (_label, techniqueId, mapped) => {
      esClient.search.mockResolvedValue(withBehaviors([{ technique_id: techniqueId }]));
      expect((await load())?.has_technique_behaviors).toBe(mapped);
    });

    it('reads a single behavior stored without a list', async () => {
      esClient.search.mockResolvedValue(withBehaviors({ technique_id: 'T1190' }));
      expect((await load())?.has_technique_behaviors).toBe(true);
    });

    it.each(['observed', 'potential'])('passes on the adversary activity %s', async (activity) => {
      esClient.search.mockResolvedValue(withExtracted({ adversary_activity: activity }));
      expect((await load())?.adversary_activity).toBe(activity);
    });

    it.each([[undefined], [null], ['likely'], [['potential']]])(
      'reads the stored adversary activity %j as not assessed',
      async (activity) => {
        esClient.search.mockResolvedValue(withExtracted({ adversary_activity: activity }));
        expect(await load()).not.toHaveProperty('adversary_activity');
      }
    );

    it('asks the index for the behaviors and the adversary activity', async () => {
      await load();
      const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;
      expect(source).toEqual(
        expect.arrayContaining(['extracted.behaviors.technique_id', 'extracted.adversary_activity'])
      );
    });
  });

  describe('the categories the report carries', () => {
    const withCategories = (categories: unknown) =>
      respond([
        {
          ...reportHit,
          _source: {
            ...reportHit._source,
            extracted: { ...reportHit._source.extracted, categories },
          },
        },
      ]);
    const load = () => loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    it('is empty when the report has none', async () => {
      expect((await load())?.categories).toEqual([]);
    });

    it('keeps string values, including ones this build does not know, and drops the rest', async () => {
      esClient.search.mockResolvedValue(
        withCategories(['ot-ics', 'some-future-category', 7, null, ''])
      );
      expect((await load())?.categories).toEqual(['ot-ics', 'some-future-category']);
    });

    it('is empty when the field is not an array', async () => {
      esClient.search.mockResolvedValue(withCategories('ot-ics'));
      expect((await load())?.categories).toEqual([]);
    });

    it('asks the index for the field', async () => {
      await load();
      const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;
      expect(source).toEqual(expect.arrayContaining(['extracted.categories']));
    });
  });

  describe('whether this space hunted the report before', () => {
    const withEvidence = (evidence: unknown) =>
      respond([{ ...reportHit, _source: { ...reportHit._source, evidence } }]);
    const load = () => loadReportHuntContext({ esClient, spaceId: 'hunt-a', reportId: 'rpt-1' });

    it('is false when the report has no evidence', async () => {
      expect((await load())?.hunted_before).toBe(false);
    });

    it('is true from a hunt stamp in this space', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([{ space_id: 'hunt-a', last_hunted_at: '2026-12-01T00:00:00.000Z' }])
      );
      expect((await load())?.hunted_before).toBe(true);
    });

    it.each([['hunted_technique_ids'], ['pending_technique_ids']])(
      'is true from %s in this space',
      async (field) => {
        esClient.search.mockResolvedValue(
          withEvidence([{ space_id: 'hunt-a', [field]: ['T1078.004'] }])
        );
        expect((await load())?.hunted_before).toBe(true);
      }
    );

    it('is false for an element with empty arrays and no stamp', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([{ space_id: 'hunt-a', hunted_technique_ids: [], pending_technique_ids: [] }])
      );
      expect((await load())?.hunted_before).toBe(false);
    });

    it('is false when only another space hunted the report', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          {
            space_id: 'hunt-b',
            last_hunted_at: '2026-12-01T00:00:00.000Z',
            hunted_technique_ids: ['T1078.004'],
          },
        ])
      );
      expect((await load())?.hunted_before).toBe(false);
    });

    it('asks the index for the stamp', async () => {
      await load();
      const source = (esClient.search as unknown as jest.Mock).mock.calls[0][0]._source;
      expect(source).toEqual(
        expect.arrayContaining([
          'evidence.last_hunted_at',
          'evidence.last_hunt_status',
          'evidence.hunt_skip_version',
        ])
      );
    });

    it('is true from a skip stamp the current gate wrote', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          {
            space_id: 'hunt-a',
            last_hunted_at: new Date().toISOString(),
            last_hunt_status: 'not_applicable',
            hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
          },
        ])
      );
      expect((await load())?.hunted_before).toBe(true);
    });

    it('is false from a skip stamp that has expired, so the report is gated again', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          {
            space_id: 'hunt-a',
            last_hunted_at: new Date(
              Date.now() - (TECHNOLOGY_GATE_SKIP_TTL_DAYS + 1) * 24 * 60 * 60 * 1000
            ).toISOString(),
            last_hunt_status: 'not_applicable',
            hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
          },
        ])
      );
      expect((await load())?.hunted_before).toBe(false);
    });

    it('is false from a skip stamp an older gate wrote, so the report is gated again', async () => {
      esClient.search.mockResolvedValue(
        withEvidence([
          {
            space_id: 'hunt-a',
            last_hunted_at: '2026-12-01T00:00:00.000Z',
            last_hunt_status: 'not_applicable',
            hunt_skip_version: CURRENT_TECHNOLOGY_GATE_VERSION - 1,
          },
        ])
      );
      expect((await load())?.hunted_before).toBe(false);
    });
  });
});
