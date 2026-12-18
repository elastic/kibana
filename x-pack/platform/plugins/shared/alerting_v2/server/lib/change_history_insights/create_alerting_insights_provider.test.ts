/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { generateChangeHistoryDocument } from '@kbn/change-history/test_utils';
import type { ChangeHistoryDocument } from '@kbn/change-history';
import type {
  ProviderRequestContext,
  VersionWindow,
} from '@kbn/change-history-insights-plugin/server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INSIGHTS_PROVIDER_ID } from '../../../common/rule_changes_history_constants';
import { createAlertingInsightsProvider } from './create_alerting_insights_provider';

const buildRule = (id: string, name: string) => ({ id, metadata: { name } }) as RuleResponse;

const buildWindow = (versionId: string, from: string, to: string): VersionWindow => ({
  versionId,
  from,
  to,
  durationMs: Date.parse(to) - Date.parse(from),
  isCurrent: false,
  state: 'active',
});

const docWithSnapshot = (snapshot: Record<string, unknown>): ChangeHistoryDocument => {
  const base = generateChangeHistoryDocument();
  return { ...base, object: { ...base.object, snapshot } };
};

const setup = () => {
  const rulesClient = { getRule: jest.fn() };
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const request = httpServerMock.createKibanaRequest();
  const getRulesClient = jest.fn().mockReturnValue(rulesClient);
  const provider = createAlertingInsightsProvider({
    getRulesClient,
    getInternalEsClient: () => esClient,
  });
  const ctx: ProviderRequestContext = {
    request,
    spaceId: 'space-a',
    esClient: {
      asCurrentUser: elasticsearchServiceMock.createElasticsearchClient(),
    },
    savedObjectsClient: savedObjectsClientMock.create(),
  };
  return { provider, rulesClient, getRulesClient, esClient, request, ctx };
};

describe('createAlertingInsightsProvider', () => {
  it('registers under the shared provider id with the rule change history scope', () => {
    const { provider } = setup();

    expect(provider.id).toBe(ALERTING_V2_INSIGHTS_PROVIDER_ID);
    expect(provider.id).toBe('alerting-v2-rule');
    expect(provider.changeHistoryScope).toEqual({
      module: 'alerting-v2',
      dataset: 'rules',
      objectType: 'alerting_rule',
    });
    expect(provider.requiredPrivileges).toEqual([
      'read_alerting-v2-rules',
      'read_alerting-v2-alerts',
    ]);
    expect(
      provider.metrics.map(({ id, computePerDayRate, lowerIsBetter, minSampleCount }) => ({
        id,
        computePerDayRate,
        lowerIsBetter,
        minSampleCount,
      }))
    ).toEqual([
      { id: 'breached_events', computePerDayRate: true, lowerIsBetter: true, minSampleCount: 5 },
      { id: 'unique_alerts', computePerDayRate: true, lowerIsBetter: true, minSampleCount: 5 },
      { id: 'recovered_events', computePerDayRate: true, minSampleCount: 5 },
    ]);
  });

  describe('authorize', () => {
    it('reads the rule as the request user and returns its name as the title', async () => {
      const { provider, rulesClient, getRulesClient, request, ctx } = setup();
      rulesClient.getRule.mockResolvedValue(buildRule('rule-1', 'CPU high'));

      await expect(provider.authorize(ctx, 'rule-1')).resolves.toEqual({
        title: 'CPU high',
      });
      expect(getRulesClient).toHaveBeenCalledWith(request);
      expect(rulesClient.getRule).toHaveBeenCalledWith({ id: 'rule-1' });
    });

    it('propagates the rules client error when the rule cannot be read', async () => {
      const { provider, rulesClient, ctx } = setup();
      const notFound = new Error('Rule not found');
      rulesClient.getRule.mockRejectedValue(notFound);

      await expect(provider.authorize(ctx, 'missing')).rejects.toBe(notFound);
    });
  });

  describe('summarizeChange', () => {
    it('reports creation when there is no previous version', () => {
      const { provider } = setup();

      expect(provider.summarizeChange?.(docWithSnapshot({ id: 'rule-1' }))).toBe('Created');
    });

    it('lists the edited top-level fields and leaves out bookkeeping fields', () => {
      const { provider } = setup();
      const previous = docWithSnapshot({
        version: 1,
        updated_at: '2026-01-01T00:00:00.000Z',
        query: { base: 'FROM logs-a' },
        schedule: { every: '1m' },
        metadata: { name: 'same' },
      });
      const current = docWithSnapshot({
        version: 2,
        updated_at: '2026-01-02T00:00:00.000Z',
        query: { base: 'FROM logs-b' },
        schedule: { every: '5m' },
        metadata: { name: 'same' },
      });

      expect(provider.summarizeChange?.(current, previous)).toBe('Updated query, schedule');
    });

    it('returns undefined when only bookkeeping fields changed', () => {
      const { provider } = setup();
      const previous = docWithSnapshot({
        version: 1,
        query: { base: 'FROM logs' },
      });
      const current = docWithSnapshot({
        version: 2,
        query: { base: 'FROM logs' },
      });

      expect(provider.summarizeChange?.(current, previous)).toBeUndefined();
    });
  });

  describe('describeChanges', () => {
    it('returns undefined when there is no previous version', () => {
      const { provider } = setup();

      expect(
        provider.describeChanges?.(docWithSnapshot({ query: { base: 'FROM logs' } }))
      ).toBeUndefined();
    });

    it('returns leaf before/after diffs while skipping bookkeeping fields', () => {
      const { provider } = setup();
      const previous = docWithSnapshot({
        version: 1,
        updated_at: '2026-01-01T00:00:00.000Z',
        query: { base: 'FROM logs', breach: { segment: '| WHERE cpu >= 90' } },
        schedule: { every: '5m', lookback: '15m' },
        metadata: { name: 'CPU rule', description: 'old' },
      });
      const current = docWithSnapshot({
        version: 2,
        updated_at: '2026-01-02T00:00:00.000Z',
        query: { base: 'FROM logs', breach: { segment: '| WHERE cpu >= 30' } },
        schedule: { every: '1m', lookback: '15m' },
        metadata: { name: 'CPU rule', tags: ['prod'] },
      });

      expect(provider.describeChanges?.(current, previous)).toEqual([
        {
          path: 'query.breach.segment',
          before: '| WHERE cpu >= 90',
          after: '| WHERE cpu >= 30',
        },
        {
          path: 'schedule.every',
          before: '5m',
          after: '1m',
        },
        {
          path: 'metadata.tags',
          after: '["prod"]',
        },
        {
          path: 'metadata.description',
          before: 'old',
        },
      ]);
    });

    it('excludes hashed and redacted paths from diffs', () => {
      const { provider } = setup();
      const previous = docWithSnapshot({
        query: { base: 'FROM logs-a' },
        secretToken: 'hash-old',
        auth: { password: '[redacted]' },
      });
      previous.object.fields = { hashed: ['secretToken'], redacted: ['auth.password'] };

      const current = docWithSnapshot({
        query: { base: 'FROM logs-b' },
        secretToken: 'hash-new',
        auth: { password: '[redacted]' },
      });
      current.object.fields = { hashed: ['secretToken'], redacted: ['auth.password'] };

      expect(provider.describeChanges?.(current, previous)).toEqual([
        { path: 'query.base', before: 'FROM logs-a', after: 'FROM logs-b' },
      ]);
    });

    it('caps the number of field changes and truncates long values', () => {
      const { provider } = setup();
      const previousSnapshot: Record<string, unknown> = {};
      const currentSnapshot: Record<string, unknown> = {};
      for (let i = 0; i < 15; i++) {
        previousSnapshot[`field_${i}`] = 'a'.repeat(250);
        currentSnapshot[`field_${i}`] = 'b'.repeat(250);
      }

      const changes = provider.describeChanges?.(
        docWithSnapshot(currentSnapshot),
        docWithSnapshot(previousSnapshot)
      );

      expect(changes).toHaveLength(10);
      expect(changes?.[0].before).toBe(`${'a'.repeat(200)}…`);
      expect(changes?.[0].after).toBe(`${'b'.repeat(200)}…`);
    });
  });

  describe('isInactiveVersion', () => {
    it.each([
      ['with enabled: false', { enabled: false }, true],
      ['with enabled: true', { enabled: true }, false],
      ['without enabled', {}, false],
    ])('reports a rule snapshot %s as inactive=%s', (_name, snapshot, expected) => {
      const { provider } = setup();

      expect(provider.isInactiveVersion?.(docWithSnapshot({ id: 'rule-1', ...snapshot }))).toBe(
        expected
      );
    });
  });

  describe('getMetrics', () => {
    const windows = [
      buildWindow('v1', '2026-01-01T00:00:00.000Z', '2026-01-05T00:00:00.000Z'),
      buildWindow('v2', '2026-01-05T00:00:00.000Z', '2026-01-10T00:00:00.000Z'),
    ];

    it('returns no metrics and skips Elasticsearch when there are no windows', async () => {
      const { provider, esClient, ctx } = setup();

      await expect(provider.getMetrics(ctx, { objectId: 'rule-1', windows: [] })).resolves.toEqual(
        {}
      );
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('runs one date_range search over .rule-events scoped to the space and rule', async () => {
      const { provider, esClient, ctx } = setup();
      esClient.search.mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
        hits: { hits: [] },
        aggregations: {
          windows: {
            buckets: {
              v1: {
                doc_count: 12,
                breached: { doc_count: 9 },
                recovered: { doc_count: 3 },
                unique_alerts: { value: 4 },
              },
              v2: {
                doc_count: 0,
                breached: { doc_count: 0 },
                recovered: { doc_count: 0 },
                unique_alerts: { value: 0 },
              },
            },
          },
        },
      });

      const metrics = await provider.getMetrics(ctx, {
        objectId: 'rule-1',
        windows,
      });

      expect(metrics).toEqual({
        v1: { breached_events: 9, unique_alerts: 4, recovered_events: 3 },
        v2: { breached_events: 0, unique_alerts: 0, recovered_events: 0 },
      });
      expect(esClient.search).toHaveBeenCalledTimes(1);
      expect(esClient.search).toHaveBeenCalledWith({
        index: '.rule-events',
        ignore_unavailable: true,
        size: 0,
        track_total_hits: false,
        query: {
          bool: {
            filter: [{ term: { space_id: 'space-a' } }, { term: { 'rule.id': 'rule-1' } }],
          },
        },
        aggs: {
          windows: {
            date_range: {
              field: '@timestamp',
              keyed: true,
              ranges: [
                {
                  key: 'v1',
                  from: '2026-01-01T00:00:00.000Z',
                  to: '2026-01-05T00:00:00.000Z',
                },
                {
                  key: 'v2',
                  from: '2026-01-05T00:00:00.000Z',
                  to: '2026-01-10T00:00:00.000Z',
                },
              ],
            },
            aggs: {
              breached: { filter: { term: { status: 'breached' } } },
              recovered: { filter: { term: { status: 'recovered' } } },
              unique_alerts: { cardinality: { field: 'alert.id' } },
            },
          },
        },
      });
    });

    it('reports null metrics for every window when .rule-events has no data to aggregate', async () => {
      const { provider, esClient, ctx } = setup();
      esClient.search.mockResolvedValue({
        took: 0,
        timed_out: false,
        _shards: { total: 0, successful: 0, failed: 0, skipped: 0 },
        hits: { hits: [] },
      });

      await expect(provider.getMetrics(ctx, { objectId: 'rule-1', windows })).resolves.toEqual({
        v1: {
          breached_events: null,
          unique_alerts: null,
          recovered_events: null,
        },
        v2: {
          breached_events: null,
          unique_alerts: null,
          recovered_events: null,
        },
      });
    });
  });
});
