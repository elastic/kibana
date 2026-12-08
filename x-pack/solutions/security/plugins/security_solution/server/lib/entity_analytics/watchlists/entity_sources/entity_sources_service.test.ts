/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { getPolicyWatchlistSourceSavedObjectId } from '../../../../../common/entity_analytics/ai_security/policies/policy_watchlist';
import { createEntitySourcesService, syncWatchlistInBackground } from './entity_sources_service';

jest.mock('../management/watchlist_config');
jest.mock('./infra/entity_source_client');
jest.mock('../entities/service');
jest.mock('./sync/index_sync');
jest.mock('../entities/utils');
jest.mock('./bulk/soft_delete');
jest.mock('@kbn/security-plugin/server/authentication/api_keys/fake_kibana_request', () => ({
  getFakeKibanaRequest: jest.fn().mockReturnValue({ fakeRequest: true }),
}));

const { mockListEntitySources } = jest.requireMock('./infra/entity_source_client') as {
  mockListEntitySources: jest.Mock;
};

const { mockWatchlistGet, mockGetEntitySourceIds, mockWatchlistList } = jest.requireMock(
  '../management/watchlist_config'
) as {
  mockWatchlistGet: jest.Mock;
  mockGetEntitySourceIds: jest.Mock;
  mockWatchlistList: jest.Mock;
};

const { mockListEntityStoreEntities } = jest.requireMock('../entities/service') as {
  mockListEntityStoreEntities: jest.Mock;
};

const {
  mockPlainIndexSync,
  mockResolveFullSyncState,
  mockMarkFullSyncProcessed,
  mockCreateIndexSyncService,
} = jest.requireMock('./sync/index_sync') as {
  mockPlainIndexSync: jest.Mock;
  mockResolveFullSyncState: jest.Mock;
  mockMarkFullSyncProcessed: jest.Mock;
  mockCreateIndexSyncService: jest.Mock;
};

const { mockGetIndexForWatchlist } = jest.requireMock('../entities/utils') as {
  mockGetIndexForWatchlist: jest.Mock;
};

const { applyBulkRemoveSource: mockApplyBulkRemoveSource } = jest.requireMock(
  './bulk/soft_delete'
) as {
  applyBulkRemoveSource: jest.Mock;
};

describe('createEntitySourcesService', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const soClient = savedObjectsClientMock.create();
  const logger = loggingSystemMock.createLogger();
  const namespace = 'default';
  const mockGetStartServices = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetStartServices.mockResolvedValue([
      { elasticsearch: { client: {} } },
      { encryptedSavedObjects: undefined },
    ]);

    mockWatchlistGet.mockResolvedValue({ name: 'VIP Users' });
    mockGetEntitySourceIds.mockResolvedValue(['source-a', 'source-c']);
    const allSources = [
      {
        id: 'source-a',
        type: 'index',
        identifierField: 'user.id',
      },
      {
        id: 'source-b',
        type: 'integration',
        integrationName: 'entityanalytics_ad',
      },
      {
        id: 'source-c',
        type: 'integration',
        integrationName: 'entityanalytics_okta',
      },
    ];
    // Mirrors the real listByIds' bulkGet-based filtering: only sources matching the requested
    // ids are returned, unlike a plain list() call.
    mockListEntitySources.mockImplementation(async (_query: unknown, ids?: string[]) => ({
      sources: ids ? allSources.filter((s) => ids.includes(s.id)) : allSources,
    }));
    mockListEntityStoreEntities
      .mockImplementationOnce(async function* () {
        yield {
          entityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
          correlationMap: new Map(),
          watchlistsByEuid: new Map(),
          maxEntityId: 'user:1',
        };
      })
      .mockImplementationOnce(async function* () {
        yield {
          entityIdsByType: { user: ['user:2'], host: ['host:1'], service: [], generic: [] },
          watchlistsByEuid: new Map(),
          maxEntityId: 'user:2',
        };
      });
    mockPlainIndexSync.mockResolvedValue([{ sourceId: 'source-c', failed: false }]);
    mockGetIndexForWatchlist.mockReturnValue('.lists-watchlist-vip-users-default');
  });

  it('syncs integration sources and skips index sources that have no stored API key', async () => {
    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: mockGetStartServices as never,
      hasEncryptionKey: true,
    });

    await service.syncWatchlist('watchlist-1');

    expect(mockWatchlistGet).toHaveBeenCalledWith('watchlist-1');
    expect(mockGetEntitySourceIds).toHaveBeenCalledWith('watchlist-1');
    expect(mockListEntitySources).toHaveBeenCalledWith({ per_page: 2 }, ['source-a', 'source-c']);
    expect(mockGetIndexForWatchlist).toHaveBeenCalledWith(namespace);

    // source-a (index) is skipped — no API key. source-c (integration) syncs.
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Skipping index source source-a: no API key stored')
    );
    expect(mockListEntityStoreEntities).toHaveBeenCalledTimes(1);
    expect(mockListEntityStoreEntities).toHaveBeenCalledWith({
      type: 'integration',
      name: 'entityanalytics_okta',
    });

    // source-c gets one page call + one tail call
    expect(mockPlainIndexSync).toHaveBeenCalledTimes(2);
    expect(mockPlainIndexSync).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          source: expect.objectContaining({ id: 'source-c' }),
          entityStoreEntityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
          watchlistsByEuid: expect.any(Map),
          pageRange: expect.objectContaining({ lte: expect.any(String) }),
        }),
      ],
      { hasNewFullSync: false }
    );
    expect(mockPlainIndexSync).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          source: expect.objectContaining({ id: 'source-c' }),
          entityStoreEntityIdsByType: { user: [], host: [], service: [], generic: [] },
        }),
      ],
      { hasNewFullSync: false }
    );

    expect(logger.info).toHaveBeenCalledWith(
      '[WatchlistSync] Completed sync for watchlist watchlist-1 (VIP Users)'
    );
  });

  it('persists the full-sync marker exactly once, after every page and the tail pass for a source have succeeded', async () => {
    mockGetEntitySourceIds.mockResolvedValue(['source-c']);
    mockListEntitySources.mockResolvedValue({
      sources: [{ id: 'source-c', type: 'integration', integrationName: 'entityanalytics_okta' }],
    });
    mockListEntityStoreEntities.mockReset().mockImplementationOnce(async function* () {
      yield {
        entityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
        watchlistsByEuid: new Map(),
        maxEntityId: 'user:1',
      };
      yield {
        entityIdsByType: { user: ['user:2'], host: [], service: [], generic: [] },
        watchlistsByEuid: new Map(),
        maxEntityId: 'user:2',
      };
    });

    // Resolved once, up front — reused for every page below plus the tail pass.
    const completedAt = '2024-03-01T00:00:00Z';
    mockResolveFullSyncState.mockResolvedValueOnce({
      hasNewFullSync: true,
      syncMarker: '2024-02-01T00:00:00Z',
      completedAt,
    });
    mockPlainIndexSync
      .mockResolvedValueOnce([{ sourceId: 'source-c', failed: false }])
      .mockResolvedValueOnce([{ sourceId: 'source-c', failed: false }])
      .mockResolvedValueOnce([{ sourceId: 'source-c', failed: false }]);

    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: mockGetStartServices as never,
      hasEncryptionKey: true,
    });

    await service.syncWatchlist('watchlist-1');

    // Resolved exactly once per source, not once per page.
    expect(mockResolveFullSyncState).toHaveBeenCalledTimes(1);
    // Two pages + one tail pass = 3 calls for this one source, all given the same resolved state.
    expect(mockPlainIndexSync).toHaveBeenCalledTimes(3);
    for (const call of mockPlainIndexSync.mock.calls) {
      expect(call[1]).toEqual({
        hasNewFullSync: true,
        syncMarker: '2024-02-01T00:00:00Z',
        completedAt,
      });
    }
    expect(mockMarkFullSyncProcessed).toHaveBeenCalledTimes(1);
    expect(mockMarkFullSyncProcessed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'source-c' }),
      completedAt
    );
  });

  it('does not persist the full-sync marker if any page for the source failed', async () => {
    mockGetEntitySourceIds.mockResolvedValue(['source-c']);
    mockListEntitySources.mockResolvedValue({
      sources: [{ id: 'source-c', type: 'integration', integrationName: 'entityanalytics_okta' }],
    });
    mockListEntityStoreEntities.mockReset().mockImplementationOnce(async function* () {
      yield {
        entityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
        watchlistsByEuid: new Map(),
        maxEntityId: 'user:1',
      };
    });

    mockResolveFullSyncState.mockResolvedValueOnce({
      hasNewFullSync: true,
      completedAt: '2024-03-01T00:00:00Z',
    });
    mockPlainIndexSync
      .mockResolvedValueOnce([{ sourceId: 'source-c', failed: false }])
      // Tail pass fails for this source.
      .mockResolvedValueOnce([{ sourceId: 'source-c', failed: true }]);

    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: mockGetStartServices as never,
      hasEncryptionKey: true,
    });

    await service.syncWatchlist('watchlist-1');

    expect(mockMarkFullSyncProcessed).not.toHaveBeenCalled();
  });

  it("does not let one source's resolveFullSyncState failure crash the whole sync, skip other sources, or skip orphaned-entity cleanup", async () => {
    mockGetEntitySourceIds.mockResolvedValue(['source-c', 'source-d']);
    mockListEntitySources.mockResolvedValue({
      sources: [
        { id: 'source-c', type: 'integration', integrationName: 'entityanalytics_okta' },
        { id: 'source-d', type: 'integration', integrationName: 'entityanalytics_ad' },
      ],
    });
    mockListEntityStoreEntities.mockReset().mockImplementation(async function* () {
      yield {
        entityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
        watchlistsByEuid: new Map(),
        maxEntityId: 'user:1',
      };
    });

    mockResolveFullSyncState.mockImplementation(async (source: { id: string }) => {
      if (source.id === 'source-c') {
        throw new Error('ES unavailable');
      }
      return { hasNewFullSync: false };
    });
    mockPlainIndexSync.mockResolvedValue([{ sourceId: 'source-c', failed: false }]);

    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: mockGetStartServices as never,
      hasEncryptionKey: true,
    });

    await expect(service.syncWatchlist('watchlist-1')).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'Failed to resolve full-sync state for source source-c: Error: ES unavailable'
      )
    );

    // source-c falls back to hasNewFullSync: false instead of being skipped — its normal
    // incremental sync still runs this cycle.
    expect(mockPlainIndexSync).toHaveBeenCalledWith(
      [expect.objectContaining({ source: expect.objectContaining({ id: 'source-c' }) })],
      { hasNewFullSync: false }
    );
    // source-d, unaffected by source-c's failure, also still ran.
    expect(mockPlainIndexSync).toHaveBeenCalledWith(
      [expect.objectContaining({ source: expect.objectContaining({ id: 'source-d' }) })],
      { hasNewFullSync: false }
    );

    // syncWatchlist reached the cleanup phase and completion log, not short-circuited by the
    // rejection.
    expect(logger.info).toHaveBeenCalledWith(
      '[WatchlistSync] Completed sync for watchlist watchlist-1 (VIP Users)'
    );
  });

  it("does not let one source's markFullSyncProcessed failure crash the whole sync, skip other sources, or skip orphaned-entity cleanup", async () => {
    mockGetEntitySourceIds.mockResolvedValue(['source-c', 'source-d']);
    mockListEntitySources.mockResolvedValue({
      sources: [
        { id: 'source-c', type: 'integration', integrationName: 'entityanalytics_okta' },
        { id: 'source-d', type: 'integration', integrationName: 'entityanalytics_ad' },
      ],
    });
    mockListEntityStoreEntities.mockReset().mockImplementation(async function* () {
      yield {
        entityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
        watchlistsByEuid: new Map(),
        maxEntityId: 'user:1',
      };
    });

    mockResolveFullSyncState.mockResolvedValue({
      hasNewFullSync: true,
      completedAt: '2024-03-01T00:00:00Z',
    });
    mockPlainIndexSync.mockResolvedValue([{ sourceId: 'source-c', failed: false }]);
    mockMarkFullSyncProcessed.mockImplementation(async (source: { id: string }) => {
      if (source.id === 'source-c') {
        throw new Error('version conflict');
      }
    });

    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: mockGetStartServices as never,
      hasEncryptionKey: true,
    });

    await expect(service.syncWatchlist('watchlist-1')).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'Failed to persist full-sync marker for source source-c: Error: version conflict'
      )
    );
    // source-d's marker is still persisted despite source-c's failure.
    expect(mockMarkFullSyncProcessed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'source-d' }),
      '2024-03-01T00:00:00Z'
    );
    expect(logger.info).toHaveBeenCalledWith(
      '[WatchlistSync] Completed sync for watchlist watchlist-1 (VIP Users)'
    );
  });

  it('uses a scoped ES client for an index source when an API key is stored', async () => {
    const mockDataEsClient = elasticsearchServiceMock.createElasticsearchClient();
    const mockCoreElasticsearchClient = {
      asScoped: jest.fn().mockReturnValue({ asCurrentUser: mockDataEsClient }),
    };
    const mockEsoClientGet = jest.fn().mockResolvedValue({
      attributes: { apiKeyId: 'key-id', apiKey: 'key-secret' },
    });
    const mockEncryptedSavedObjects = {
      getClient: () => ({ getDecryptedAsInternalUser: mockEsoClientGet }),
    };

    const getStartServices = jest
      .fn()
      .mockResolvedValue([
        { elasticsearch: { client: mockCoreElasticsearchClient } },
        { encryptedSavedObjects: mockEncryptedSavedObjects },
      ]);

    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: getStartServices as never,
      hasEncryptionKey: true,
    });

    await service.syncWatchlist('watchlist-1');

    // source-a (index) should be synced via the scoped client
    expect(mockCreateIndexSyncService).toHaveBeenCalledWith(
      expect.objectContaining({
        internalEsClient: esClient,
        dataEsClient: mockDataEsClient,
      })
    );
    // source-c (integration) uses the plain esClient for both
    expect(mockCreateIndexSyncService).toHaveBeenCalledWith(
      expect.objectContaining({
        internalEsClient: esClient,
        dataEsClient: esClient,
      })
    );
  });

  describe('a built-in index source', () => {
    const builtInId = getPolicyWatchlistSourceSavedObjectId(namespace);
    const internalClient = elasticsearchServiceMock.createElasticsearchClient();
    const scopedClient = elasticsearchServiceMock.createElasticsearchClient();
    const sourceSyncedWith = (stored: Record<string, unknown>, withKey: boolean) => {
      mockGetEntitySourceIds.mockResolvedValue([stored.id]);
      mockListEntitySources.mockResolvedValue({ sources: [stored] });
      const getStartServices = jest.fn().mockResolvedValue([
        {
          elasticsearch: {
            client: {
              asInternalUser: internalClient,
              asScoped: jest.fn().mockReturnValue({ asCurrentUser: scopedClient }),
            },
          },
        },
        {
          encryptedSavedObjects: withKey
            ? {
                getClient: () => ({
                  getDecryptedAsInternalUser: jest
                    .fn()
                    .mockResolvedValue({ attributes: { apiKeyId: 'kid', apiKey: 'secret' } }),
                }),
              }
            : undefined,
        },
      ]);
      return createEntitySourcesService({
        esClient,
        soClient,
        logger,
        namespace,
        getStartServices: getStartServices as never,
        hasEncryptionKey: true,
      });
    };

    it('with no key is read as Kibana, by the definition in code and not by what is stored on it', async () => {
      const service = sourceSyncedWith(
        {
          id: builtInId,
          type: 'index',
          name: 'ai-policy-findings',
          indexPattern: 'some-other-index',
          queryRule: '*',
          identifierField: 'user.name',
        },
        false
      );

      await service.syncWatchlist('watchlist-1');

      expect(mockCreateIndexSyncService).toHaveBeenCalledWith(
        expect.objectContaining({ dataEsClient: internalClient })
      );
      const [[{ source }]] = mockPlainIndexSync.mock.calls[0];
      expect(source).toMatchObject({
        indexPattern: '.rule-events',
        identifierField: 'user.email',
        sourceIdentifierField: 'data.user.email',
      });
      expect(source.queryRule).toContain(`rule.id: ai-security-${namespace}-*`);
    });

    it('with a key is read with that key, as any index source is', async () => {
      const service = sourceSyncedWith(
        {
          id: builtInId,
          type: 'index',
          apiKeyId: 'kid',
          indexPattern: 'mine',
          identifierField: 'a',
        },
        true
      );

      await service.syncWatchlist('watchlist-1');

      expect(mockCreateIndexSyncService).toHaveBeenCalledWith(
        expect.objectContaining({ dataEsClient: scopedClient })
      );
      const [[{ source }]] = mockPlainIndexSync.mock.calls[0];
      expect(source.indexPattern).toBe('mine');
    });

    it('is only the one with the built-in ID: any other keyless index source is skipped', async () => {
      const service = sourceSyncedWith(
        { id: 'made-elsewhere', type: 'index', indexPattern: '.rule-events', identifierField: 'a' },
        false
      );

      await service.syncWatchlist('watchlist-1');

      expect(mockCreateIndexSyncService).not.toHaveBeenCalled();
    });
  });

  it('does not treat a referenced source as orphaned just because the space has more than 10 sources total', async () => {
    // descriptorClient.list({}) with no ids would only return the first 10 sources across the
    // whole space; scoping the lookup to this watchlist's own referenced ids must not lose a
    // source just because other watchlists in the space have many more sources than that.
    const manySources = Array.from({ length: 15 }, (_, i) => ({
      id: `other-source-${i}`,
      type: 'integration' as const,
      integrationName: 'entityanalytics_ad' as const,
    }));
    mockGetEntitySourceIds.mockResolvedValue(['source-a', 'source-c']);
    mockListEntitySources.mockImplementation(async (_query: unknown, ids?: string[]) => {
      const allSources = [
        { id: 'source-a', type: 'index' as const, identifierField: 'user.id' },
        { id: 'source-c', type: 'integration' as const, integrationName: 'entityanalytics_okta' },
        ...manySources,
      ];
      return { sources: ids ? allSources.filter((s) => ids.includes(s.id)) : allSources };
    });

    const service = createEntitySourcesService({
      esClient,
      soClient,
      logger,
      namespace,
      getStartServices: mockGetStartServices as never,
      hasEncryptionKey: true,
    });

    await service.syncWatchlist('watchlist-1');

    // The lookup is scoped to exactly this watchlist's referenced ids (not a space-wide,
    // 10-capped list), so source-c is found and synced despite 15 unrelated sources existing.
    expect(mockListEntitySources).toHaveBeenCalledWith({ per_page: 2 }, ['source-a', 'source-c']);
    expect(mockListEntityStoreEntities).toHaveBeenCalledWith({
      type: 'integration',
      name: 'entityanalytics_okta',
    });
  });

  describe('syncAllWatchlists', () => {
    const createService = () =>
      createEntitySourcesService({
        esClient,
        soClient,
        logger,
        namespace,
        getStartServices: mockGetStartServices as never,
        hasEncryptionKey: true,
      });

    it('syncs each watchlist returned by list', async () => {
      mockWatchlistList.mockResolvedValue([
        { id: 'wl-1', name: 'VIP Users' },
        { id: 'wl-2', name: 'Privileged Hosts' },
      ]);

      const service = createService();
      // Stub syncWatchlist indirectly via the mocks it calls
      mockWatchlistGet.mockResolvedValue({ name: 'stub' });
      mockGetEntitySourceIds.mockResolvedValue([]);
      mockListEntitySources.mockResolvedValue({ sources: [] });

      await service.syncAllWatchlists();

      expect(mockWatchlistList).toHaveBeenCalledTimes(1);
      // syncWatchlist is called once per watchlist — get is the first call it makes
      expect(mockWatchlistGet).toHaveBeenCalledTimes(2);
      expect(mockWatchlistGet).toHaveBeenCalledWith('wl-1');
      expect(mockWatchlistGet).toHaveBeenCalledWith('wl-2');
    });

    it('skips sync and logs debug when no watchlists exist', async () => {
      mockWatchlistList.mockResolvedValue([]);

      const service = createService();
      await service.syncAllWatchlists();

      expect(logger.debug).toHaveBeenCalledWith(
        'No watchlists found for namespace "default". Skipping sync.'
      );
      expect(mockWatchlistGet).not.toHaveBeenCalled();
    });

    it('filters out watchlists without an id', async () => {
      mockWatchlistList.mockResolvedValue([
        { id: 'wl-1', name: 'VIP Users' },
        { id: undefined, name: 'No ID' },
        { name: 'Also No ID' },
      ]);

      const service = createService();
      mockWatchlistGet.mockResolvedValue({ name: 'stub' });
      mockGetEntitySourceIds.mockResolvedValue([]);
      mockListEntitySources.mockResolvedValue({ sources: [] });

      await service.syncAllWatchlists();

      expect(mockWatchlistGet).toHaveBeenCalledTimes(1);
      expect(mockWatchlistGet).toHaveBeenCalledWith('wl-1');
    });

    it('cleans up orphaned entities when no sources are linked', async () => {
      mockWatchlistList.mockResolvedValue([{ id: 'wl-1', name: 'Cleaned' }]);

      const service = createService();
      mockWatchlistGet.mockResolvedValue({ name: 'Cleaned', id: 'wl-1' });
      mockGetEntitySourceIds.mockResolvedValue([]);
      mockListEntitySources.mockResolvedValue({ sources: [] });

      // Mock: aggregation returns one orphaned source ID (not csv)
      esClient.search
        .mockResolvedValueOnce({
          aggregations: {
            source_ids: {
              buckets: [
                { key: 'orphaned-source-1', doc_count: 3 },
                { key: 'csv', doc_count: 2 },
              ],
            },
          },
        } as never)
        // Mock: buildWatchlistsByEuid — first search returns euids
        .mockResolvedValueOnce({
          hits: { hits: [{ _source: { entity: { id: 'user:alice' } } }] },
        } as never)
        // Mock: buildWatchlistsByEuid — entity store query for watchlist memberships
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _source: {
                  entity: { id: 'user:alice', attributes: { watchlists: ['wl-1'] } },
                },
              },
            ],
          },
        } as never)
        // Mock: findEntitiesBySource — paginated search for stale entities
        .mockResolvedValueOnce({
          hits: { hits: [{ _id: 'user:alice:doc1' }] },
        } as never);

      await service.syncAllWatchlists();

      expect(mockApplyBulkRemoveSource).toHaveBeenCalledWith(
        expect.objectContaining({
          staleEntities: [{ docId: 'user:alice:doc1', sourceId: 'orphaned-source-1' }],
        })
      );
      // no active sources so plainIndexSync is never called
      expect(mockPlainIndexSync).not.toHaveBeenCalled();
    });

    it('treats a referenced-but-deleted source as orphaned instead of active, so its entities are still cleaned up', async () => {
      mockWatchlistList.mockResolvedValue([{ id: 'wl-1', name: 'Cleaned' }]);

      const service = createService();
      mockWatchlistGet.mockResolvedValue({ name: 'Cleaned', id: 'wl-1' });
      // The watchlist still references 'deleted-source-1' (e.g. a delete-then-unlink removal
      // was interrupted before the unlink completed), but list() no longer returns it.
      mockGetEntitySourceIds.mockResolvedValue(['deleted-source-1']);
      mockListEntitySources.mockResolvedValue({ sources: [] });

      esClient.search
        .mockResolvedValueOnce({
          aggregations: {
            source_ids: { buckets: [{ key: 'deleted-source-1', doc_count: 3 }] },
          },
        } as never)
        // buildWatchlistsByEuid — euids from the watchlist index
        .mockResolvedValueOnce({
          hits: { hits: [{ _source: { entity: { id: 'user:alice' } } }] },
        } as never)
        // buildWatchlistsByEuid — entity store query for watchlist memberships
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _source: {
                  entity: { id: 'user:alice', attributes: { watchlists: ['wl-1'] } },
                },
              },
            ],
          },
        } as never)
        // findEntitiesBySource — paginated search for stale entities
        .mockResolvedValueOnce({
          hits: { hits: [{ _id: 'user:alice:doc1' }] },
        } as never);

      await service.syncAllWatchlists();

      // Not excluded from cleanup just because it's still referenced — it was deleted, so its
      // entities must still be cleaned up rather than being permanently retained.
      expect(mockApplyBulkRemoveSource).toHaveBeenCalledWith(
        expect.objectContaining({
          staleEntities: [{ docId: 'user:alice:doc1', sourceId: 'deleted-source-1' }],
        })
      );
    });

    it('continues syncing remaining watchlists when one fails', async () => {
      mockWatchlistList.mockResolvedValue([
        { id: 'wl-1', name: 'Failing' },
        { id: 'wl-2', name: 'Succeeding' },
      ]);

      const service = createService();
      mockWatchlistGet
        .mockRejectedValueOnce(new Error('get failed'))
        .mockResolvedValueOnce({ name: 'Succeeding' });
      mockGetEntitySourceIds.mockResolvedValue([]);
      mockListEntitySources.mockResolvedValue({ sources: [] });

      await service.syncAllWatchlists();

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to sync watchlist "Failing" (wl-1): get failed')
      );
      // Second watchlist still synced
      expect(mockWatchlistGet).toHaveBeenCalledWith('wl-2');
    });

    it('stops syncing remaining watchlists when abort signal fires between iterations', async () => {
      mockWatchlistList.mockResolvedValue([
        { id: 'wl-1', name: 'First' },
        { id: 'wl-2', name: 'Second' },
      ]);

      const controller = new AbortController();
      const service = createService();

      // Abort after the first watchlist completes
      mockWatchlistGet.mockImplementationOnce(async () => {
        controller.abort();
        return { name: 'First' };
      });
      mockGetEntitySourceIds.mockResolvedValue([]);
      mockListEntitySources.mockResolvedValue({ sources: [] });

      await service.syncAllWatchlists({ abortSignal: controller.signal });

      expect(mockWatchlistGet).toHaveBeenCalledTimes(1);
      expect(mockWatchlistGet).toHaveBeenCalledWith('wl-1');
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('Abort signal received: stopping watchlist sync')
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining(
          'Watchlist sync for namespace "default" stopped (abort) before all 2 watchlist(s) were processed'
        )
      );
      expect(logger.info).not.toHaveBeenCalledWith(
        expect.stringMatching(/Completed sync of 2 watchlist/)
      );
    });

    it('does not sync any watchlists when abort signal is already fired', async () => {
      mockWatchlistList.mockResolvedValue([{ id: 'wl-1', name: 'VIP Users' }]);

      const controller = new AbortController();
      controller.abort();

      const service = createService();
      await service.syncAllWatchlists({ abortSignal: controller.signal });

      expect(mockWatchlistGet).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining(
          'Watchlist sync for namespace "default" stopped (abort) before all 1 watchlist(s) were processed'
        )
      );
    });
  });

  describe('syncWatchlist abort handling', () => {
    const createService = () =>
      createEntitySourcesService({
        esClient,
        soClient,
        logger,
        namespace,
        getStartServices: mockGetStartServices as never,
        hasEncryptionKey: true,
      });

    it('skips cleanup when abort signal fires after plainIndexSync', async () => {
      const controller = new AbortController();

      // Need one active source so the paginated loop calls plainIndexSync at least once
      mockGetEntitySourceIds.mockResolvedValue(['source-c']);
      mockListEntitySources.mockResolvedValue({
        sources: [{ id: 'source-c', type: 'integration', integrationName: 'entityanalytics_okta' }],
      });
      mockListEntityStoreEntities.mockImplementationOnce(async function* () {
        yield {
          entityIdsByType: { user: ['user:1'], host: [], service: [], generic: [] },
          correlationMap: new Map(),
          watchlistsByEuid: new Map(),
          maxEntityId: 'user:1',
        };
      });

      // Abort mid-way through syncWatchlist, after plainIndexSync runs
      mockPlainIndexSync.mockImplementation(async () => {
        controller.abort();
        return [{ sourceId: 'source-c', failed: false }];
      });

      const service = createService();
      await service.syncWatchlist('watchlist-1', controller.signal);

      // First page pass calls plainIndexSync; abort fires so tail pass is skipped
      expect(mockPlainIndexSync).toHaveBeenCalledTimes(1);
      // cleanupOrphanedEntities triggers an esClient.search for orphaned source agg —
      // it should not be called after abort
      expect(esClient.search).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining(
          'Abort signal received: after index sync for watchlist watchlist-1, skipping cleanup'
        )
      );
    });
  });

  describe('syncWatchlistInBackground', () => {
    it('resolves and logs completion when the sync succeeds', async () => {
      await syncWatchlistInBackground({
        watchlistId: 'watchlist-1',
        logContext: 'TestCaller',
        esClient,
        soClient,
        logger,
        namespace,
        getStartServices: mockGetStartServices as never,
        hasEncryptionKey: true,
      });

      expect(logger.info).toHaveBeenCalledWith(
        '[TestCaller] Background sync completed for watchlist watchlist-1'
      );
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('Background sync failed')
      );
    });

    it('never rejects, and logs a warning when the sync fails', async () => {
      mockWatchlistGet.mockRejectedValueOnce(new Error('boom'));

      await expect(
        syncWatchlistInBackground({
          watchlistId: 'watchlist-1',
          logContext: 'TestCaller',
          esClient,
          soClient,
          logger,
          namespace,
          getStartServices: mockGetStartServices as never,
          hasEncryptionKey: true,
        })
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledWith(
        '[TestCaller] Background sync failed for watchlist watchlist-1: boom'
      );
    });
  });
});
