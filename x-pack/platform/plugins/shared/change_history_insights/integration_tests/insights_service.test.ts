/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { Client } from '@elastic/elasticsearch';
import { ALERT_EVENTS_MAPPINGS } from '@kbn/alerting-v2-schemas';
import { ChangeHistoryClient, DATA_STREAM_NAME, FLAGS } from '@kbn/change-history';
import type { ChangeHistoryActionId } from '@kbn/change-history';
import { asKibanaClient } from '@kbn/change-history/test_utils';
import type { CoreStart } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { EsTestCluster } from '@kbn/test';
import { createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import type { MetricComparison, MetricValue, VersionInsight } from '../common';
import { MS_PER_DAY } from '../common';
import { ProviderRegistry } from '../server/registry/provider_registry';
import { ChangeHistoryClientPool } from '../server/services/change_history_pool';
import { InsightsService } from '../server/services/insights_service';
import type { InsightsProvider, ProviderRequestContext, RawVersionMetrics } from '../server/types';

const RULE_EVENTS_DATA_STREAM = '.rule-events';
const RULE_EVENTS_TEMPLATE = 'change-history-insights-test-rule-events';
const SCOPE = { module: 'alerting-v2', dataset: 'rules', objectType: 'alerting_rule' } as const;
const PROVIDER_ID = 'alerting-v2-rule';
const RULE_ID = 'rule-1';
const SPACE_ID = 'default';
const OTHER_SPACE_ID = 'other-space';
const KIBANA_VERSION = '9.4.0';
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

type RuleEventStatus = 'breached' | 'recovered';

interface RuleEventSeed {
  readonly atMs: number;
  readonly spaceId: string;
  readonly status: RuleEventStatus;
  readonly alertId: string;
  readonly ruleId?: string;
}

interface VersionSeed {
  readonly atMs: number;
  readonly sequence: number;
  readonly action: ChangeHistoryActionId;
  readonly spaceId?: string;
  readonly isDeletion?: boolean;
  readonly enabled?: boolean;
}

interface WindowBucket {
  readonly breached: { readonly doc_count: number };
  readonly recovered: { readonly doc_count: number };
  readonly unique_alerts: { readonly value: number };
}

interface WindowAggregations {
  readonly windows: {
    readonly buckets: Readonly<Record<string, WindowBucket | undefined>>;
  };
}

const toIso = (ms: number) => new Date(ms).toISOString();

const repeat = (count: number, make: (index: number) => RuleEventSeed): RuleEventSeed[] =>
  Array.from({ length: count }, (_value, index) => make(index));

const metric = (value: number | null, perDay: number | null): MetricValue => ({ value, perDay });

const rawMetricsOf = ({ metrics }: VersionInsight) =>
  Object.fromEntries(
    Object.entries(metrics).map(([id, { value, perDay }]) => [id, metric(value, perDay)])
  );

const comparisonsOf = ({ metrics }: VersionInsight) =>
  Object.fromEntries(Object.entries(metrics).map(([id, { comparison }]) => [id, comparison]));

const lowSampleCount = (baselineVersionId: string): MetricComparison => ({
  baselineVersionId,
  verdict: 'insufficient_data',
  reason: 'low_sample_count',
});

const MIN_SAMPLE_COUNT = 5;

const createRuleEventsProvider = (esClient: Client): InsightsProvider => ({
  id: PROVIDER_ID,
  label: 'Alerting rules',
  changeHistoryScope: SCOPE,
  metrics: [
    {
      id: 'breached_events',
      label: 'Breached events',
      format: 'number',
      computePerDayRate: true,
      lowerIsBetter: true,
      minSampleCount: MIN_SAMPLE_COUNT,
    },
    {
      id: 'unique_alerts',
      label: 'Unique alerts',
      format: 'number',
      computePerDayRate: true,
      lowerIsBetter: true,
      minSampleCount: MIN_SAMPLE_COUNT,
    },
    {
      id: 'recovered_events',
      label: 'Recovered events',
      format: 'number',
      computePerDayRate: true,
      minSampleCount: MIN_SAMPLE_COUNT,
    },
  ],
  async authorize() {
    return { title: 'Rule 1' };
  },
  isInactiveVersion: (document) => document.object.snapshot.enabled === false,
  async getMetrics({ spaceId }, { objectId, windows }): Promise<RawVersionMetrics> {
    if (windows.length === 0) {
      return {};
    }

    const response = await esClient.search<unknown, WindowAggregations>({
      index: RULE_EVENTS_DATA_STREAM,
      ignore_unavailable: true,
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [{ term: { space_id: spaceId } }, { term: { 'rule.id': objectId } }],
        },
      },
      aggs: {
        windows: {
          date_range: {
            field: '@timestamp',
            keyed: true,
            ranges: windows.map(({ versionId, from, to }) => ({ key: versionId, from, to })),
          },
          aggs: {
            breached: { filter: { term: { status: 'breached' } } },
            recovered: { filter: { term: { status: 'recovered' } } },
            unique_alerts: { cardinality: { field: 'alert.id' } },
          },
        },
      },
    });

    const buckets = response.aggregations?.windows.buckets ?? {};
    return Object.fromEntries(
      windows.map(({ versionId }) => {
        const bucket = buckets[versionId];
        return [
          versionId,
          {
            breached_events: bucket?.breached.doc_count ?? null,
            unique_alerts: bucket?.unique_alerts.value ?? null,
            recovered_events: bucket?.recovered.doc_count ?? null,
          },
        ];
      })
    );
  },
});

const createDenyingSecurity = () => {
  const atSpace = jest.fn(async () => ({ hasAllRequested: false }));
  const security = {
    authz: {
      mode: { useRbacForRequest: () => true },
      actions: { api: { actionFromRouteTag: (tag: string) => `api:${tag}` } },
      checkPrivilegesWithRequest: () => ({ atSpace }),
    },
  } as unknown as SecurityPluginStart;
  return { security, atSpace };
};

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return Boom.isBoom(error) ? error.output.statusCode : error;
  }
  throw new Error('Expected the promise to reject');
};

describe('InsightsService against Elasticsearch', () => {
  let esServer: EsTestCluster;
  let esClient: Client;
  let metricsEsClient: Client;
  let historySearch: jest.SpyInstance;
  let metricsSearch: jest.SpyInstance;
  const logger = loggerMock.create();

  const deleteRuleEvents = async () => {
    await esClient.indices.deleteDataStream({ name: RULE_EVENTS_DATA_STREAM }).catch(() => {});
    await esClient.indices.deleteIndexTemplate({ name: RULE_EVENTS_TEMPLATE }).catch(() => {});
  };

  const createRuleEvents = async () => {
    await esClient.indices.putIndexTemplate({
      name: RULE_EVENTS_TEMPLATE,
      index_patterns: [RULE_EVENTS_DATA_STREAM],
      data_stream: { hidden: true },
      priority: 500,
      template: { mappings: ALERT_EVENTS_MAPPINGS },
    });
    await esClient.indices.createDataStream({ name: RULE_EVENTS_DATA_STREAM });
  };

  const seedRuleEvents = async (events: readonly RuleEventSeed[]) => {
    const { errors } = await esClient.bulk({
      refresh: true,
      operations: events.flatMap(({ atMs, spaceId, status, alertId, ruleId = RULE_ID }) => [
        { create: { _index: RULE_EVENTS_DATA_STREAM } },
        {
          '@timestamp': toIso(atMs),
          space_id: spaceId,
          rule: { id: ruleId, version: 1 },
          status,
          type: 'alert',
          alert: { id: alertId },
        },
      ]),
    });
    expect(errors).toBe(false);
  };

  const seedVersions = async (versions: readonly VersionSeed[]) => {
    const client = new ChangeHistoryClient({
      module: SCOPE.module,
      dataset: SCOPE.dataset,
      logger,
      kibanaVersion: KIBANA_VERSION,
    });
    await client.initialize(esClient);
    for (const {
      atMs,
      sequence,
      action,
      spaceId = SPACE_ID,
      isDeletion,
      enabled = true,
    } of versions) {
      await client.log(
        {
          objectType: SCOPE.objectType,
          objectId: RULE_ID,
          sequence,
          timestamp: toIso(atMs),
          snapshot: { name: 'Rule 1', threshold: sequence, enabled },
        },
        {
          action,
          username: 'elastic',
          spaceId,
          refresh: true,
          data: isDeletion ? { event: { type: 'deletion' } } : undefined,
        }
      );
    }
  };

  const createService = (
    provider: InsightsProvider,
    { nowMs, security }: { readonly nowMs: number; readonly security?: SecurityPluginStart }
  ) => {
    const registry = new ProviderRegistry();
    registry.register(provider);
    const pool = new ChangeHistoryClientPool({
      logger,
      kibanaVersion: KIBANA_VERSION,
      internalEsClient: esClient,
      userProfileService: {} as CoreStart['userProfile'],
    });
    return new InsightsService({ registry, pool, security, now: () => nowMs });
  };

  const createContext = (spaceId: string = SPACE_ID): ProviderRequestContext => ({
    request: httpServerMock.createKibanaRequest(),
    spaceId,
    esClient: { asCurrentUser: esClient },
    savedObjectsClient: savedObjectsClientMock.create(),
  });

  beforeAll(async () => {
    FLAGS.FEATURE_ENABLED = true;
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'info' }),
    });
    await esServer.start();
    esClient = asKibanaClient(esServer.getClient());
    metricsEsClient = esClient.child({});
  }, 5 * 60_000);

  afterAll(async () => {
    await esServer?.stop();
    FLAGS.FEATURE_ENABLED = false;
  });

  beforeEach(() => {
    historySearch = jest.spyOn(esClient, 'search');
    metricsSearch = jest.spyOn(metricsEsClient, 'search');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await deleteRuleEvents();
    await esClient.indices.deleteDataStream({ name: DATA_STREAM_NAME }).catch(() => {});
    await esClient.indices.deleteIndexTemplate({ name: DATA_STREAM_NAME }).catch(() => {});
  });

  it('correlates every version with `.rule-events` in a single date_range search', async () => {
    const nowMs = Date.now();
    const v1Ms = nowMs - 4 * MS_PER_DAY;
    const v2Ms = nowMs - 2 * MS_PER_DAY;
    const v3Ms = nowMs - 1 * MS_PER_DAY;

    await seedVersions([
      { atMs: v1Ms, sequence: 1, action: 'rule_create' },
      { atMs: v2Ms, sequence: 2, action: 'rule_update' },
      { atMs: v3Ms, sequence: 3, action: 'rule_update' },
      { atMs: v1Ms, sequence: 1, action: 'rule_create', spaceId: OTHER_SPACE_ID },
    ]);
    await createRuleEvents();
    await seedRuleEvents([
      ...repeat(10, (index) => ({
        atMs: v1Ms + (index + 1) * MS_PER_HOUR,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: `alert-${index % 4}`,
      })),
      ...repeat(2, (index) => ({
        atMs: v1Ms + (20 + index) * MS_PER_HOUR,
        spaceId: SPACE_ID,
        status: 'recovered',
        alertId: `alert-${index}`,
      })),
      ...repeat(2, (index) => ({
        atMs: v2Ms + (index + 1) * MS_PER_HOUR,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: 'alert-v2',
      })),
      { atMs: v2Ms + 5 * MS_PER_HOUR, spaceId: SPACE_ID, status: 'recovered', alertId: 'alert-v2' },
      ...repeat(25, (index) => ({
        atMs: v1Ms + (index + 1) * MS_PER_MINUTE,
        spaceId: OTHER_SPACE_ID,
        status: 'breached',
        alertId: `other-alert-${index}`,
      })),
      ...repeat(7, (index) => ({
        atMs: v1Ms + (index + 1) * MS_PER_MINUTE,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: `rule-2-alert-${index}`,
        ruleId: 'rule-2',
      })),
    ]);

    const provider = createRuleEventsProvider(metricsEsClient);
    const getMetrics = jest.spyOn(provider, 'getMetrics');
    const service = createService(provider, { nowMs });
    const ctx = createContext();

    const result = await service.getObjectInsights(ctx, {
      providerId: PROVIDER_ID,
      objectId: RULE_ID,
    });

    expect(result).toMatchObject({
      providerId: PROVIDER_ID,
      objectId: RULE_ID,
      objectTitle: 'Rule 1',
      hasMore: false,
    });
    expect(result.versions.map(({ window, action }) => ({ ...window, action }))).toEqual([
      {
        versionId: expect.any(String),
        sequence: 3,
        from: toIso(v3Ms),
        to: toIso(nowMs),
        durationMs: MS_PER_DAY,
        isCurrent: true,
        state: 'active',
        action: 'rule_update',
      },
      {
        versionId: expect.any(String),
        sequence: 2,
        from: toIso(v2Ms),
        to: toIso(v3Ms),
        durationMs: MS_PER_DAY,
        isCurrent: false,
        state: 'active',
        action: 'rule_update',
      },
      {
        versionId: expect.any(String),
        sequence: 1,
        from: toIso(v1Ms),
        to: toIso(v2Ms),
        durationMs: 2 * MS_PER_DAY,
        isCurrent: false,
        state: 'active',
        action: 'rule_create',
      },
    ]);
    expect(result.versions.map(rawMetricsOf)).toEqual([
      {
        breached_events: metric(0, 0),
        unique_alerts: metric(0, 0),
        recovered_events: metric(0, 0),
      },
      {
        breached_events: metric(2, 2),
        unique_alerts: metric(1, 1),
        recovered_events: metric(1, 1),
      },
      {
        breached_events: metric(10, 5),
        unique_alerts: metric(4, 2),
        recovered_events: metric(2, 1),
      },
    ]);

    const [v3, v2, v1] = result.versions;
    const v2Id = v2.window.versionId;
    const v1Id = v1.window.versionId;
    expect(v3.baselineVersionId).toBe(v2Id);
    expect(comparisonsOf(v3)).toEqual({
      breached_events: lowSampleCount(v2Id),
      unique_alerts: lowSampleCount(v2Id),
      recovered_events: lowSampleCount(v2Id),
    });
    expect(v2.baselineVersionId).toBe(v1Id);
    expect(comparisonsOf(v2)).toEqual({
      breached_events: {
        baselineVersionId: v1Id,
        verdict: 'improved',
        direction: 'down',
        percentChange: -60,
      },
      unique_alerts: {
        baselineVersionId: v1Id,
        verdict: 'improved',
        direction: 'down',
        percentChange: -50,
      },
      recovered_events: lowSampleCount(v1Id),
    });
    expect(v1.baselineVersionId).toBeUndefined();
    expect(Object.values(comparisonsOf(v1))).toEqual([undefined, undefined, undefined]);

    expect(getMetrics).toHaveBeenCalledTimes(1);
    expect(getMetrics).toHaveBeenCalledWith(ctx, {
      objectId: RULE_ID,
      windows: result.versions.map(({ window }) => window),
    });
    expect(metricsSearch).toHaveBeenCalledTimes(1);
    expect(metricsSearch.mock.calls[0][0].aggs.windows.date_range.ranges).toHaveLength(3);
  });

  it('scopes history and `.rule-events` to the request space', async () => {
    const nowMs = Date.now();
    const v1Ms = nowMs - 4 * MS_PER_DAY;
    await seedVersions([
      { atMs: v1Ms, sequence: 1, action: 'rule_create' },
      { atMs: v1Ms, sequence: 1, action: 'rule_create', spaceId: OTHER_SPACE_ID },
    ]);
    await createRuleEvents();
    await seedRuleEvents([
      ...repeat(3, (index) => ({
        atMs: v1Ms + (index + 1) * MS_PER_HOUR,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: 'default-alert',
      })),
      ...repeat(25, (index) => ({
        atMs: v1Ms + (index + 1) * MS_PER_MINUTE,
        spaceId: OTHER_SPACE_ID,
        status: 'breached',
        alertId: `other-alert-${index % 5}`,
      })),
    ]);
    const service = createService(createRuleEventsProvider(metricsEsClient), { nowMs });

    const [defaultSpace, otherSpace] = await Promise.all(
      [SPACE_ID, OTHER_SPACE_ID].map((spaceId) =>
        service.getObjectInsights(createContext(spaceId), {
          providerId: PROVIDER_ID,
          objectId: RULE_ID,
        })
      )
    );

    expect(defaultSpace.versions).toHaveLength(1);
    expect(defaultSpace.versions[0].metrics).toEqual({
      breached_events: metric(3, 0.75),
      unique_alerts: metric(1, 0.25),
      recovered_events: metric(0, 0),
    });
    expect(otherSpace.versions).toHaveLength(1);
    expect(otherSpace.versions[0].metrics).toEqual({
      breached_events: metric(25, 6.25),
      unique_alerts: metric(5, 1.25),
      recovered_events: metric(0, 0),
    });
  });

  it('excludes the deletion from the metrics query and suppresses rates for short windows', async () => {
    const nowMs = Date.now();
    const deletedMs = nowMs - MS_PER_HOUR;
    const v1Ms = deletedMs - 20 * MS_PER_MINUTE;
    await seedVersions([
      { atMs: v1Ms, sequence: 1, action: 'rule_create' },
      { atMs: deletedMs, sequence: 2, action: 'rule_delete', isDeletion: true },
    ]);
    await createRuleEvents();
    await seedRuleEvents([
      ...repeat(2, (index) => ({
        atMs: v1Ms + (index + 1) * 5 * MS_PER_MINUTE,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: 'alert-1',
      })),
      {
        atMs: deletedMs + MS_PER_MINUTE,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: 'alert-1',
      },
    ]);
    const provider = createRuleEventsProvider(metricsEsClient);
    const getMetrics = jest.spyOn(provider, 'getMetrics');
    const service = createService(provider, { nowMs });

    const { versions } = await service.getObjectInsights(createContext(), {
      providerId: PROVIDER_ID,
      objectId: RULE_ID,
    });

    const [deletion, v1] = versions;
    expect(deletion.action).toBe('rule_delete');
    expect(deletion.window).toMatchObject({
      from: toIso(deletedMs),
      to: toIso(deletedMs),
      durationMs: 0,
      isCurrent: false,
      state: 'deleted',
    });
    expect(deletion.metrics).toEqual({
      breached_events: metric(null, null),
      unique_alerts: metric(null, null),
      recovered_events: metric(null, null),
    });
    expect(v1.window).toMatchObject({
      from: toIso(v1Ms),
      to: toIso(deletedMs),
      durationMs: 20 * MS_PER_MINUTE,
      state: 'active',
    });
    expect(v1.metrics).toEqual({
      breached_events: metric(2, null),
      unique_alerts: metric(1, null),
      recovered_events: metric(0, null),
    });
    expect(getMetrics).toHaveBeenCalledTimes(1);
    expect(getMetrics.mock.calls[0][1].windows).toEqual([v1.window]);
    expect(metricsSearch).toHaveBeenCalledTimes(1);
  });

  it('reports a disabled version as inactive and compares the re-enabled version with the one before', async () => {
    const nowMs = Date.now();
    const reEnabledMs = nowMs - MS_PER_DAY;
    const disabledMs = reEnabledMs - 2 * MS_PER_HOUR;
    const createdMs = disabledMs - 2 * MS_PER_DAY;
    await seedVersions([
      { atMs: createdMs, sequence: 1, action: 'rule_create' },
      { atMs: disabledMs, sequence: 2, action: 'rule_disable', enabled: false },
      { atMs: reEnabledMs, sequence: 3, action: 'rule_enable' },
    ]);
    await createRuleEvents();
    await seedRuleEvents([
      ...repeat(20, (index) => ({
        atMs: createdMs + (index + 1) * 2 * MS_PER_HOUR,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: `alert-${index % 4}`,
      })),
      ...repeat(10, (index) => ({
        atMs: reEnabledMs + (index + 1) * 2 * MS_PER_HOUR,
        spaceId: SPACE_ID,
        status: 'breached',
        alertId: `alert-${index % 2}`,
      })),
    ]);
    const provider = createRuleEventsProvider(metricsEsClient);
    const getMetrics = jest.spyOn(provider, 'getMetrics');
    const service = createService(provider, { nowMs });

    const { versions } = await service.getObjectInsights(createContext(), {
      providerId: PROVIDER_ID,
      objectId: RULE_ID,
    });

    expect(
      versions.map((insight) => ({
        ...insight.window,
        action: insight.action,
        metrics: rawMetricsOf(insight),
      }))
    ).toEqual([
      {
        versionId: expect.any(String),
        sequence: 3,
        from: toIso(reEnabledMs),
        to: toIso(nowMs),
        durationMs: MS_PER_DAY,
        isCurrent: true,
        state: 'active',
        action: 'rule_enable',
        metrics: {
          breached_events: metric(10, 10),
          unique_alerts: metric(2, 2),
          recovered_events: metric(0, 0),
        },
      },
      {
        versionId: expect.any(String),
        sequence: 2,
        from: toIso(disabledMs),
        to: toIso(reEnabledMs),
        durationMs: 2 * MS_PER_HOUR,
        isCurrent: false,
        state: 'inactive',
        action: 'rule_disable',
        metrics: {
          breached_events: metric(0, null),
          unique_alerts: metric(0, null),
          recovered_events: metric(0, null),
        },
      },
      {
        versionId: expect.any(String),
        sequence: 1,
        from: toIso(createdMs),
        to: toIso(disabledMs),
        durationMs: 2 * MS_PER_DAY,
        isCurrent: false,
        state: 'active',
        action: 'rule_create',
        metrics: {
          breached_events: metric(20, 10),
          unique_alerts: metric(4, 2),
          recovered_events: metric(0, 0),
        },
      },
    ]);

    const [reEnabled, disabled, created] = versions;
    const createdId = created.window.versionId;
    expect(reEnabled.baselineVersionId).toBe(createdId);
    expect(comparisonsOf(reEnabled)).toEqual({
      breached_events: {
        baselineVersionId: createdId,
        verdict: 'no_change',
        direction: 'flat',
        percentChange: 0,
      },
      unique_alerts: {
        baselineVersionId: createdId,
        verdict: 'no_change',
        direction: 'flat',
        percentChange: 0,
      },
      recovered_events: lowSampleCount(createdId),
    });
    expect(disabled.baselineVersionId).toBeUndefined();
    expect(Object.values(comparisonsOf(disabled))).toEqual([undefined, undefined, undefined]);
    expect(created.baselineVersionId).toBeUndefined();

    expect(getMetrics).toHaveBeenCalledTimes(1);
    expect(getMetrics.mock.calls[0][1].windows).toEqual(versions.map(({ window }) => window));
    expect(metricsSearch).toHaveBeenCalledTimes(1);
  });

  it('returns null metrics instead of failing when `.rule-events` does not exist', async () => {
    const nowMs = Date.now();
    await seedVersions([{ atMs: nowMs - 2 * MS_PER_DAY, sequence: 1, action: 'rule_create' }]);
    await deleteRuleEvents();
    expect(await esClient.indices.exists({ index: RULE_EVENTS_DATA_STREAM })).toBe(false);
    const service = createService(createRuleEventsProvider(metricsEsClient), { nowMs });

    const { versions } = await service.getObjectInsights(createContext(), {
      providerId: PROVIDER_ID,
      objectId: RULE_ID,
    });

    expect(metricsSearch).toHaveBeenCalledTimes(1);
    const response = await metricsSearch.mock.results[0].value;
    expect(response._shards.total).toBe(0);
    expect(response.aggregations).toBeUndefined();
    expect(versions).toHaveLength(1);
    expect(versions[0].metrics).toEqual({
      breached_events: metric(null, null),
      unique_alerts: metric(null, null),
      recovered_events: metric(null, null),
    });
  });

  describe('authorization', () => {
    const nowMs = Date.now();

    beforeEach(async () => {
      await seedVersions([{ atMs: nowMs - MS_PER_DAY, sequence: 1, action: 'rule_create' }]);
      await createRuleEvents();
      historySearch.mockClear();
    });

    it('rejects callers without the provider privileges before any Elasticsearch search', async () => {
      const { security, atSpace } = createDenyingSecurity();
      const provider = {
        ...createRuleEventsProvider(metricsEsClient),
        requiredPrivileges: ['rules_read'],
      };
      const authorize = jest.spyOn(provider, 'authorize');
      const service = createService(provider, { nowMs, security });

      expect(
        await statusOf(
          service.getObjectInsights(createContext(), { providerId: PROVIDER_ID, objectId: RULE_ID })
        )
      ).toBe(403);
      expect(atSpace).toHaveBeenCalledWith(SPACE_ID, { kibana: ['api:rules_read'] });
      expect(authorize).not.toHaveBeenCalled();
      expect(historySearch).not.toHaveBeenCalled();
      expect(metricsSearch).not.toHaveBeenCalled();
    });

    it('rejects objects the provider does not authorize before any Elasticsearch search', async () => {
      const provider: InsightsProvider = {
        ...createRuleEventsProvider(metricsEsClient),
        async authorize() {
          throw Boom.forbidden('Unauthorized to get rule');
        },
      };
      const service = createService(provider, { nowMs });

      expect(
        await statusOf(
          service.getObjectInsights(createContext(), { providerId: PROVIDER_ID, objectId: RULE_ID })
        )
      ).toBe(403);
      expect(historySearch).not.toHaveBeenCalled();
      expect(metricsSearch).not.toHaveBeenCalled();
    });
  });
});
