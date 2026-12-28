/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
  savedObjectsRepositoryMock,
} from '@kbn/core/server/mocks';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { AlertingServerStart as AlertingV2ServerStart } from '@kbn/alerting-v2-plugin/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { createDetectionSnapshotSources } from './detection_snapshot_sources';

const setup = ({ isDecisionTreesEnabled = false } = {}) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const soRepository = savedObjectsRepositoryMock.create();
  const findRules = jest.fn();
  const getRulesClientWithRequestInSpace = jest.fn().mockResolvedValue({ findRules });
  const getAll = jest.fn();
  const request = httpServerMock.createKibanaRequest();
  const sources = createDetectionSnapshotSources({
    request,
    esClient,
    soRepository,
    listSpaceIds: async () => ['default'],
    alertingVTwo: { getRulesClientWithRequestInSpace } as unknown as AlertingV2ServerStart,
    actions: {
      getUnsecuredActionsClient: () => ({ getAll }),
    } as unknown as ActionsPluginStart,
    isMemoryEnabled: false,
    isDecisionTreesEnabled,
    logger: loggingSystemMock.createLogger(),
  });
  return {
    sources,
    esClient,
    soRepository,
    findRules,
    getRulesClientWithRequestInSpace,
    getAll,
    request,
  };
};

describe('createDetectionSnapshotSources', () => {
  it('reads enabled alert rules with the task request in the given space', async () => {
    const { sources, findRules, getRulesClientWithRequestInSpace, request } = setup();
    findRules.mockResolvedValue({
      items: [{ id: 'rule-1', metadata: { name: 'checkout latency' } }],
      total: 7,
    });

    await expect(
      sources.findEligibleRules('marketing', { page: 2, perPage: 500 })
    ).resolves.toEqual({
      rules: [{ id: 'rule-1', name: 'checkout latency', tags: [] }],
      total: 7,
    });
    expect(getRulesClientWithRequestInSpace).toHaveBeenCalledWith(request, 'marketing');
    expect(findRules).toHaveBeenCalledWith({
      filter: 'kind: alert and enabled: true',
      page: 2,
      perPage: 500,
      sortField: 'name',
      sortOrder: 'asc',
    });
  });

  it('lists every connector with its type and inbound flag', async () => {
    const { sources, getAll } = setup();
    getAll.mockResolvedValue([
      { actionTypeId: '.datadog', isInboundEventsEnabled: true },
      { actionTypeId: '.slack2', isInboundEventsEnabled: false },
    ]);

    await expect(sources.listConnectors('default')).resolves.toEqual([
      { actionTypeId: '.datadog', isInboundEventsEnabled: true },
      { actionTypeId: '.slack2', isInboundEventsEnabled: false },
    ]);
  });

  it('splits the alert activity of a space by source', async () => {
    const { sources, esClient } = setup();
    esClient.search.mockResponse({
      aggregations: {
        significant_events: { alerts: { value: 3 } },
        external: { alerts: { value: 7 }, sources: { value: 2 } },
        connector_sources: { buckets: [{ key: 'datadog' }] },
      },
    } as unknown as Awaited<ReturnType<typeof esClient.search>>);

    const { signal } = new AbortController();
    await expect(
      sources.getAlertActivity('marketing', ['datadog', 'datadog'], signal)
    ).resolves.toEqual({
      significant_events_24h: 3,
      external_alerts_24h: 7,
      external_sources_active_24h: 2,
      activeConnectorSources: ['datadog'],
    });

    const [{ index, query, aggs }] = esClient.search.mock.calls[0] as [
      { index: string; query: unknown; aggs: Record<string, unknown> },
    ];
    expect(index).toBe('.rule-events');
    expect(esClient.search.mock.calls[0][0]).toMatchObject({ allow_partial_search_results: false });
    expect(esClient.search.mock.calls[0][1]).toEqual({ signal });
    expect(query).toEqual({
      bool: {
        filter: [
          { term: { space_id: 'marketing' } },
          { range: { '@timestamp': { gte: 'now-24h' } } },
        ],
      },
    });
    expect(aggs.external).toMatchObject({
      filter: {
        bool: {
          must_not: [{ term: { source: 'internal' } }, { prefix: { source: 'elastic.' } }],
        },
      },
    });
    expect(aggs.connector_sources).toEqual({
      terms: { field: 'source', include: ['datadog'], size: 1 },
    });
  });

  it('skips the connector aggregation without connector sources', async () => {
    const { sources, esClient } = setup();
    esClient.search.mockResponse({} as Awaited<ReturnType<typeof esClient.search>>);

    await expect(
      sources.getAlertActivity('default', [], new AbortController().signal)
    ).resolves.toEqual({
      significant_events_24h: 0,
      external_alerts_24h: 0,
      external_sources_active_24h: 0,
      activeConnectorSources: [],
    });
    const [{ aggs }] = esClient.search.mock.calls[0] as [{ aggs: Record<string, unknown> }];
    expect(aggs).not.toHaveProperty('connector_sources');
  });

  describe('getSettings', () => {
    const { signal } = new AbortController();

    const stubSavedObjects = (
      soRepository: ReturnType<typeof setup>['soRepository'],
      {
        quota,
        ledgerCount = 0,
        sources,
      }: {
        quota?: { enabled: boolean; limits: Record<string, number | null> };
        ledgerCount?: number;
        sources: { total: number; enabled: number };
      }
    ) => {
      soRepository.get.mockImplementation(async (type) => {
        if (type === 'nightshift-investigation-quota-settings' && quota) {
          return { attributes: quota } as Awaited<ReturnType<typeof soRepository.get>>;
        }
        if (type === 'nightshift-investigation-quota-ledger') {
          return { attributes: { count: ledgerCount } } as Awaited<
            ReturnType<typeof soRepository.get>
          >;
        }
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(type);
      });
      soRepository.find.mockImplementation((async ({
        type,
        filter,
      }: {
        type: string;
        filter?: string;
      }) => ({
        saved_objects: [],
        total: type === 'nightshift-source' ? (filter ? sources.enabled : sources.total) : 0,
      })) as unknown as typeof soRepository.find);
    };

    it('reports an enforced limit that today count reached, and omits unlimited limits', async () => {
      const { sources, soRepository } = setup();
      stubSavedObjects(soRepository, {
        quota: {
          enabled: true,
          limits: {
            automatic_investigation: 5,
            manual_investigation: null,
            total_investigation: null,
          },
        },
        ledgerCount: 5,
        sources: { total: 4, enabled: 3 },
      });

      const settings = await sources.getSettings('default', signal);

      expect(settings).toMatchObject({
        quota_enabled: true,
        quota_limit_automatic: 5,
        quota_limit_reached_today: true,
        nightshift_sources_total: 4,
        nightshift_sources_enabled: 3,
      });
      expect(settings).not.toHaveProperty('quota_limit_manual');
      expect(settings).not.toHaveProperty('quota_limit_total');
      expect(settings).not.toHaveProperty('decision_trees');
    });

    it('reports the decision tree count when enabled and omits it when the search fails', async () => {
      const { sources, soRepository, esClient } = setup({ isDecisionTreesEnabled: true });
      stubSavedObjects(soRepository, { sources: { total: 0, enabled: 0 } });
      esClient.search.mockResolvedValueOnce({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: { hits: [] },
      });

      await expect(sources.getSettings('default', signal)).resolves.toMatchObject({
        decision_trees: 0,
      });

      esClient.search.mockRejectedValueOnce(new Error('es down'));

      const settings = await sources.getSettings('default', signal);
      expect(settings).not.toHaveProperty('decision_trees');
      expect(settings).toHaveProperty('nightshift_sources_total', 0);
    });

    it('does not report a reached limit while the quota is disabled', async () => {
      const { sources, soRepository } = setup();
      stubSavedObjects(soRepository, {
        quota: {
          enabled: false,
          limits: { automatic_investigation: 1, manual_investigation: 1, total_investigation: 1 },
        },
        ledgerCount: 9,
        sources: { total: 0, enabled: 0 },
      });

      await expect(sources.getSettings('default', signal)).resolves.toMatchObject({
        quota_enabled: false,
        quota_limit_reached_today: false,
      });
    });
  });
});
