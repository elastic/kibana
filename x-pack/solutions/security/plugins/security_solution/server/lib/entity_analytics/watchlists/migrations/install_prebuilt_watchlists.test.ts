/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  loggingSystemMock,
  savedObjectsClientMock as mockSavedObjectsClient,
  elasticsearchServiceMock,
} from '@kbn/core/server/mocks';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { installPrebuiltWatchlists, getPrebuiltWatchlists } from './install_prebuilt_watchlists';
import {
  getPrebuiltEntitySourceSavedObjectId,
  getPrivilegedUserWatchlistSavedObjectId,
  PRIVILEGED_USER_WATCHLIST_NAME,
  RESERVED_WATCHLIST_NAMES,
} from '../../../../../common/entity_analytics/watchlists/constants';
import type { ExperimentalFeatures } from '../../../../../common/experimental_features';

// Must match watchlistConfigTypeName in the source
const WATCHLIST_CONFIG_TYPE_NAME = 'watchlist-config';

const mockWatchlistGet = jest.fn();
const mockWatchlistCreate = jest.fn();
const mockAddEntitySourceReference = jest.fn();
const mockEntitySourceCreate = jest.fn();
const mockEntitySourceList = jest.fn();
const mockBuiltInIndexSourceCreate = jest.fn();
const mockSetSyncMarkerIndex = jest.fn();

jest.mock('../entity_sources/infra', () => ({
  watchlistEntitySourceTypeName: 'watchlist-entity-source',
  WatchlistEntitySourceClient: jest.fn().mockImplementation(() => ({
    create: (...args: unknown[]) => mockEntitySourceCreate(...args),
    list: (...args: unknown[]) => mockEntitySourceList(...args),
    createBuiltInIndexSource: (...args: unknown[]) => mockBuiltInIndexSourceCreate(...args),
    setSyncMarkerIndex: (...args: unknown[]) => mockSetSyncMarkerIndex(...args),
  })),
  getLastFullSyncMarkersIndex: (namespace: string, integration: string) =>
    integration === 'entityanalytics_ad'
      ? `logs-entityanalytics_ad.user-${namespace}`
      : `logs-entityanalytics_okta.entity-${namespace}`,
}));

jest.mock('../management/watchlist_config', () => ({
  WatchlistConfigClient: jest.fn().mockImplementation(() => ({
    get: (...args: unknown[]) => mockWatchlistGet(...args),
    create: (...args: unknown[]) => mockWatchlistCreate(...args),
    addEntitySourceReference: (...args: unknown[]) => mockAddEntitySourceReference(...args),
  })),
}));

// Captured reference so tests can control soClient behaviour (e.g. cleanup checks)
let mockScopedSoClient: ReturnType<typeof mockSavedObjectsClient.create>;

jest.mock('../../utils/internal_saved_objects_client', () => ({
  buildNamespacedInternalSavedObjectsClientUnsafe: jest.fn(() => mockScopedSoClient),
}));

const buildSpacesResponse = (spaceIds: string[]) => ({
  page: 1,
  per_page: 1000,
  total: spaceIds.length,
  saved_objects: spaceIds.map((id) => ({
    id,
    attributes: { name: id },
    type: 'space',
    references: [],
    score: 1,
  })),
});

const buildEmptySpacesResponse = () => ({
  page: 1,
  per_page: 1000,
  total: 0,
  saved_objects: [],
});

describe('installPrebuiltWatchlists', function () {
  const mockGetStartServices = jest.fn();
  const mockAuditLogger = auditLoggerMock.create();
  const mockLogger = loggingSystemMock.createLogger();
  const mockEsClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
  const mockSoClient = mockSavedObjectsClient.create();
  let mockCreateInternalRepository: jest.Mock;

  const callInstall = (extraFeatures: Partial<ExperimentalFeatures> = {}) =>
    installPrebuiltWatchlists({
      auditLogger: mockAuditLogger,
      logger: mockLogger,
      getStartServices: mockGetStartServices,
      kibanaVersion: '9.0.0',
      hasEncryptionKey: true,
      experimentalFeatures: {
        entityAnalyticsWatchlistEnabled: true,
        ...extraFeatures,
      } as ExperimentalFeatures,
    });

  const emptyFindResponse = () => ({
    saved_objects: [],
    total: 0,
    page: 1,
    per_page: 10,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockScopedSoClient = mockSavedObjectsClient.create();
    // Default: find returns nothing, so the fast-path (canonical ID check via watchlistClient.get)
    // is the only lookup that matters for existing tests.
    mockScopedSoClient.find.mockResolvedValue(emptyFindResponse());
    mockWatchlistCreate.mockImplementation(async (_attrs, opts?: { id?: string }) => {
      if (!opts?.id) {
        throw new Error('Prebuilt watchlist creation must always pass a deterministic id');
      }

      return { id: opts.id };
    });
    mockEntitySourceCreate.mockResolvedValue({ id: 'entity-source-id' });
    mockEntitySourceList.mockResolvedValue({ sources: [] });
    mockBuiltInIndexSourceCreate.mockResolvedValue({ id: 'built-in-source-id' });
    mockSetSyncMarkerIndex.mockResolvedValue({ id: 'entity-source-id' });
    mockAddEntitySourceReference.mockResolvedValue(undefined);
    // Mirror core `find` behavior: the hidden `space` type is only queryable when
    // it is explicitly passed via `includedHiddenTypes`; otherwise `find` returns
    // an empty result. This guards against regressing back to an un-scoped repo.
    mockCreateInternalRepository = jest
      .fn()
      .mockImplementation((includedHiddenTypes?: string[]) => {
        if (includedHiddenTypes?.includes('space')) {
          return mockSoClient;
        }
        const repoWithoutSpaceAccess = mockSavedObjectsClient.create();
        repoWithoutSpaceAccess.find.mockResolvedValue(buildEmptySpacesResponse());
        return repoWithoutSpaceAccess;
      });
    mockGetStartServices.mockResolvedValue([
      {
        savedObjects: {
          createInternalRepository: mockCreateInternalRepository,
        },
        elasticsearch: {
          client: {
            asInternalUser: mockEsClient,
          },
        },
      },
    ]);
  });

  it('requests the hidden space saved object type so custom spaces are discovered', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default', 'custom-space']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockCreateInternalRepository).toHaveBeenCalledWith(['space']);
    // default + custom-space
    expect(mockWatchlistCreate).toHaveBeenCalledTimes(2);
  });

  it('should install in default namespace even when no spaces are found', async () => {
    mockSoClient.find.mockResolvedValue(buildEmptySpacesResponse());
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockWatchlistCreate).toHaveBeenCalledTimes(1);
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining(`Prebuilt watchlist '${PRIVILEGED_USER_WATCHLIST_NAME}' initialized.`)
    );
  });

  it('should skip creation when the prebuilt watchlist already exists', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockResolvedValue({
      id: getPrivilegedUserWatchlistSavedObjectId('default'),
    });

    await callInstall();

    expect(mockWatchlistGet).toHaveBeenCalledWith(
      getPrivilegedUserWatchlistSavedObjectId('default')
    );
    expect(mockWatchlistCreate).not.toHaveBeenCalled();
  });

  it('should create the prebuilt watchlist when it does not exist', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockWatchlistCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: PRIVILEGED_USER_WATCHLIST_NAME,
        description: 'System-managed watchlist for tracking privileged users',
        managed: true,
      }),
      { id: getPrivilegedUserWatchlistSavedObjectId('default'), skipNameValidation: true }
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining(`Prebuilt watchlist '${PRIVILEGED_USER_WATCHLIST_NAME}' initialized.`)
    );
  });

  it('should log an error when get throws a non-"not found" error', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Connection refused'));

    await callInstall();

    expect(mockWatchlistCreate).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining(
        `Error checking prebuilt watchlist '${PRIVILEGED_USER_WATCHLIST_NAME}': Connection refused`
      )
    );
  });

  it('should install prebuilt watchlists in multiple namespaces', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default', 'space-1']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockWatchlistCreate).toHaveBeenCalledTimes(2);
  });

  it('should create integration entity sources with managed: true', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    // Both okta and ad entity sources should be created with managed: true
    expect(mockEntitySourceCreate).toHaveBeenCalledTimes(2);
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'okta', managed: true })
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'ad', managed: true })
    );
  });

  it('creates the okta and ad entity sources with deterministic ids', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      getPrebuiltEntitySourceSavedObjectId('okta', 'default'),
      expect.objectContaining({ name: 'okta' })
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      getPrebuiltEntitySourceSavedObjectId('ad', 'default'),
      expect.objectContaining({ name: 'ad' })
    );
  });

  it('assigns distinct ids to different sources and to the same source in different spaces', () => {
    const oktaDefault = getPrebuiltEntitySourceSavedObjectId('okta', 'default');
    const adDefault = getPrebuiltEntitySourceSavedObjectId('ad', 'default');
    const oktaOther = getPrebuiltEntitySourceSavedObjectId('okta', 'other');

    expect(new Set([oktaDefault, adDefault, oktaOther]).size).toBe(3);
    expect(getPrebuiltEntitySourceSavedObjectId('okta', 'default')).toBe(oktaDefault);
  });

  it('does not link a source whose name only partially matches the prebuilt name', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
    mockEntitySourceList.mockImplementation(async ({ name }: { name: string }) => ({
      sources: name === 'ad' ? [{ id: 'ad-hoc-source-id', name: 'ad hoc' }] : [],
    }));

    await callInstall();

    expect(mockAddEntitySourceReference).not.toHaveBeenCalledWith(
      expect.any(String),
      'ad-hoc-source-id'
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      getPrebuiltEntitySourceSavedObjectId('ad', 'default'),
      expect.objectContaining({ name: 'ad' })
    );
  });

  it('links the existing source when another node created it first', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
    mockEntitySourceCreate.mockRejectedValue(new Error('Saved object conflict'));
    mockEntitySourceList
      .mockResolvedValueOnce({ sources: [] })
      .mockResolvedValueOnce({ sources: [{ id: 'created-by-other-node', name: 'okta' }] })
      .mockResolvedValueOnce({ sources: [] })
      .mockResolvedValueOnce({ sources: [{ id: 'created-by-other-node', name: 'ad' }] });

    await callInstall();

    expect(mockAddEntitySourceReference).toHaveBeenCalledWith(
      expect.any(String),
      'created-by-other-node'
    );
    expect(mockAddEntitySourceReference).toHaveBeenCalledTimes(2);
  });

  describe('deduplicating existing entity sources', () => {
    const ENTITY_SOURCE_TYPE_NAME = 'watchlist-entity-source';
    const WATCHLIST_ID = getPrivilegedUserWatchlistSavedObjectId('default');

    const buildSource = (id: string, createdAt: string, name = 'okta') => ({
      id,
      type: ENTITY_SOURCE_TYPE_NAME,
      attributes: { name },
      references: [],
      score: 1,
      created_at: createdAt,
    });

    const arrangeDuplicates = (sources: ReturnType<typeof buildSource>[]) => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockResolvedValue({ id: WATCHLIST_ID });
      mockScopedSoClient.find.mockImplementation((async ({
        type,
        filter,
      }: {
        type: string;
        filter?: string;
      }) => {
        if (type === ENTITY_SOURCE_TYPE_NAME) {
          const matches = filter?.includes('"okta"') ? sources : [];
          return { saved_objects: matches, total: matches.length, page: 1, per_page: 10 };
        }
        return {
          saved_objects: [
            {
              id: WATCHLIST_ID,
              type: WATCHLIST_CONFIG_TYPE_NAME,
              attributes: {},
              score: 1,
              references: sources.map(({ id }) => ({
                id,
                type: ENTITY_SOURCE_TYPE_NAME,
                name: `entity-source_${id}`,
              })),
            },
          ],
          total: 1,
          page: 1,
          per_page: 10,
        };
      }) as never);
    };

    it('keeps the oldest source when no id is deterministic', async () => {
      arrangeDuplicates([buildSource('newer', '2025-05-12'), buildSource('older', '2025-04-20')]);

      await callInstall();

      expect(mockScopedSoClient.delete).toHaveBeenCalledWith(ENTITY_SOURCE_TYPE_NAME, 'newer', {
        refresh: 'wait_for',
      });
      expect(mockScopedSoClient.delete).not.toHaveBeenCalledWith(
        ENTITY_SOURCE_TYPE_NAME,
        'older',
        expect.anything()
      );
      expect(mockScopedSoClient.update).toHaveBeenCalledWith(
        WATCHLIST_CONFIG_TYPE_NAME,
        WATCHLIST_ID,
        {},
        {
          references: [{ id: 'older', type: ENTITY_SOURCE_TYPE_NAME, name: 'entity-source_older' }],
          refresh: 'wait_for',
        }
      );
    });

    it('does not delete a source whose name only contains the prebuilt name as a word', async () => {
      arrangeDuplicates([
        buildSource('prebuilt', '2025-04-20'),
        buildSource('user-created', '2025-05-12', 'okta hoc'),
      ]);

      await callInstall();

      expect(mockScopedSoClient.delete).not.toHaveBeenCalled();
    });

    it('keeps the deterministic id even when a random one is older', async () => {
      const deterministicId = getPrebuiltEntitySourceSavedObjectId('okta', 'default');
      arrangeDuplicates([
        buildSource('random-older', '2025-04-20'),
        buildSource(deterministicId, '2025-05-12'),
      ]);

      await callInstall();

      expect(mockScopedSoClient.delete).toHaveBeenCalledWith(
        ENTITY_SOURCE_TYPE_NAME,
        'random-older',
        { refresh: 'wait_for' }
      );
      expect(mockScopedSoClient.delete).not.toHaveBeenCalledWith(
        ENTITY_SOURCE_TYPE_NAME,
        deterministicId,
        expect.anything()
      );
    });
  });

  it('sets integrations.syncMarkerIndex when creating the okta and ad entity sources', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        name: 'okta',
        integrations: { syncMarkerIndex: 'logs-entityanalytics_okta.entity-default' },
      })
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        name: 'ad',
        integrations: { syncMarkerIndex: 'logs-entityanalytics_ad.user-default' },
      })
    );
  });

  describe('backfilling integrations.syncMarkerIndex on existing entity sources', () => {
    it('backfills syncMarkerIndex when an existing managed integration source is missing it', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      mockEntitySourceList.mockImplementation(async ({ name }: { name: string }) => ({
        sources: [
          {
            id: `existing-${name}-source-id`,
            type: 'entity_analytics_integration',
            name,
            managed: true,
            enabled: name === 'okta',
            ...(name === 'okta' ? {} : { integrations: { syncMarkerIndex: 'already-set' } }),
            // No `integrations` block on okta — simulates a source created before this fix.
          },
        ],
      }));

      await callInstall();

      expect(mockEntitySourceCreate).not.toHaveBeenCalled();
      expect(mockSetSyncMarkerIndex).toHaveBeenCalledWith(
        'existing-okta-source-id',
        'logs-entityanalytics_okta.entity-default'
      );
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.stringContaining(
          "Backfilled missing integrations.syncMarkerIndex on entity source 'okta'"
        )
      );
    });

    it('does not touch existing syncData when backfilling syncMarkerIndex', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      mockEntitySourceList.mockResolvedValue({
        sources: [
          {
            id: 'existing-okta-source-id',
            type: 'entity_analytics_integration',
            name: 'okta',
            managed: true,
            enabled: true,
            integrations: { syncData: { lastUpdateProcessed: '2024-01-01T00:00:00Z' } },
          },
        ],
      });

      await callInstall();

      // Only the marker index is handed to the client, which writes nothing else
      expect(mockSetSyncMarkerIndex).toHaveBeenCalledWith(
        'existing-okta-source-id',
        'logs-entityanalytics_okta.entity-default'
      );
    });

    it('does not backfill when syncMarkerIndex is already set', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      mockEntitySourceList.mockResolvedValue({
        sources: [
          {
            id: 'existing-okta-source-id',
            type: 'entity_analytics_integration',
            name: 'okta',
            managed: true,
            enabled: true,
            integrations: { syncMarkerIndex: 'logs-entityanalytics_okta.entity-default' },
          },
        ],
      });

      await callInstall();

      expect(mockSetSyncMarkerIndex).not.toHaveBeenCalled();
    });
  });

  it('entity source index patterns use each space namespace', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['space-2']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        name: 'okta',
        indexPattern: 'logs-entityanalytics_okta.user-default',
      })
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        name: 'ad',
        indexPattern: 'logs-entityanalytics_ad.user-default',
      })
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        name: 'okta',
        indexPattern: 'logs-entityanalytics_okta.user-space-2',
      })
    );
    expect(mockEntitySourceCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        name: 'ad',
        indexPattern: 'logs-entityanalytics_ad.user-space-2',
      })
    );
  });

  it('should deduplicate default namespace when it appears in spaces response', async () => {
    mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default', 'space-1']));
    mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

    await callInstall();

    // default is in the spaces response AND always added — should still only run twice, not three times
    expect(mockWatchlistCreate).toHaveBeenCalledTimes(2);
  });

  describe('find-by-attribute fallback', () => {
    const buildFindResult = (id: string, referenceCount = 0, createdAt = '2024-01-01') => ({
      id,
      type: WATCHLIST_CONFIG_TYPE_NAME,
      attributes: { name: PRIVILEGED_USER_WATCHLIST_NAME, managed: true },
      references: Array.from({ length: referenceCount }, (_, i) => ({
        id: `source-${i}`,
        name: `entity-source_source-${i}`,
        type: 'watchlist-entity-source',
      })),
      created_at: createdAt,
      score: 0,
    });

    it('reuses the watchlist found by attribute when the canonical ID is not found', async () => {
      const LEGACY_ID = 'privileged-user-monitoring-watchlist-id';
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      mockScopedSoClient.find.mockResolvedValue({
        saved_objects: [buildFindResult(LEGACY_ID, 3)],
        total: 1,
        page: 1,
        per_page: 10,
      });

      await callInstall();

      expect(mockWatchlistCreate).not.toHaveBeenCalled();
      expect(mockAddEntitySourceReference).toHaveBeenCalledWith(LEGACY_ID, expect.any(String));
    });

    it('keeps the oldest watchlist when duplicates exist and deletes the rest', async () => {
      const REAL_ID = 'privileged-user-monitoring-watchlist-id';
      const DUPE_ID = 'privileged-user-monitoring-watchlist-id-default';
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      mockScopedSoClient.find.mockResolvedValue({
        // Real watchlist is older; duplicate was created later on upgrade
        saved_objects: [
          buildFindResult(DUPE_ID, 2, '2025-05-12'),
          buildFindResult(REAL_ID, 3, '2025-04-20'),
        ],
        total: 2,
        page: 1,
        per_page: 10,
      });
      mockScopedSoClient.delete.mockResolvedValue({});

      await callInstall();

      expect(mockScopedSoClient.delete).toHaveBeenCalledWith(WATCHLIST_CONFIG_TYPE_NAME, DUPE_ID, {
        refresh: 'wait_for',
      });
      expect(mockScopedSoClient.delete).not.toHaveBeenCalledWith(
        WATCHLIST_CONFIG_TYPE_NAME,
        REAL_ID,
        expect.anything()
      );
      expect(mockWatchlistCreate).not.toHaveBeenCalled();
      expect(mockAddEntitySourceReference).toHaveBeenCalledWith(REAL_ID, expect.any(String));
    });

    it('creates with the canonical ID when no managed watchlist is found by attribute', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      // mockScopedSoClient.find already returns empty by default from beforeEach

      await callInstall();

      expect(mockWatchlistCreate).toHaveBeenCalledWith(expect.anything(), {
        id: getPrivilegedUserWatchlistSavedObjectId('default'),
        skipNameValidation: true,
      });
    });

    it('works independently per namespace with no cross-space interference', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['space-1']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));
      // find returns empty → both default and space-1 create fresh
      // (space-1's canonical ID must not be confused with default's)

      await callInstall();

      expect(mockWatchlistCreate).toHaveBeenCalledTimes(2);
      expect(mockWatchlistCreate).toHaveBeenCalledWith(expect.anything(), {
        id: getPrivilegedUserWatchlistSavedObjectId('space-1'),
        skipNameValidation: true,
      });
    });
  });

  describe('with spaceId defined', () => {
    it('skips space discovery and installs only for the specified space', async () => {
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

      await installPrebuiltWatchlists({
        auditLogger: mockAuditLogger,
        logger: mockLogger,
        getStartServices: mockGetStartServices,
        kibanaVersion: '9.0.0',
        hasEncryptionKey: true,
        spaceId: 'my-space',
      });

      // Space discovery should be skipped — no call with the hidden 'space' type
      expect(mockCreateInternalRepository).not.toHaveBeenCalledWith(['space']);
      // Only one watchlist created — for 'my-space', not for 'default' or any other space
      expect(mockWatchlistCreate).toHaveBeenCalledTimes(1);
      expect(mockWatchlistCreate).toHaveBeenCalledWith(expect.anything(), {
        id: getPrivilegedUserWatchlistSavedObjectId('my-space'),
        skipNameValidation: true,
      });
    });
  });

  describe('the AI policy findings watchlist', () => {
    const aiFeatures = { entityAnalyticsAiSecurityPoc: true };

    it('is in the list only where entityAnalyticsAiSecurityPoc is on', () => {
      const names = (features?: typeof aiFeatures) =>
        getPrebuiltWatchlists('default', features).map((w) => w.name);
      expect(names()).toEqual([PRIVILEGED_USER_WATCHLIST_NAME]);
      expect(names({ entityAnalyticsAiSecurityPoc: false })).toEqual([
        PRIVILEGED_USER_WATCHLIST_NAME,
      ]);
      expect(names(aiFeatures)).toEqual([PRIVILEGED_USER_WATCHLIST_NAME, 'AI policy findings']);
    });

    it('has no duplicate names beside the others', () => {
      const names = getPrebuiltWatchlists('default', aiFeatures).map((w) => w.name);
      expect(new Set(names).size).toBe(names.length);
    });

    it('installs with the flag on, in every space, with its own stable ID in each', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default', 'custom-space']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

      await callInstall(aiFeatures);

      for (const space of ['default', 'custom-space']) {
        expect(mockWatchlistCreate).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'AI policy findings', managed: true, riskModifier: 1 }),
          { id: `ai-policy-findings-watchlist-id-${space}`, skipNameValidation: true }
        );
      }
    });

    it('does not install with the flag off', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

      await callInstall();

      expect(mockWatchlistCreate).toHaveBeenCalledTimes(1);
      expect(mockWatchlistCreate).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'AI policy findings' }),
        expect.anything()
      );
      expect(mockBuiltInIndexSourceCreate).not.toHaveBeenCalled();
    });

    it('makes its index source through the installer, never through create, which needs a request', async () => {
      mockSoClient.find.mockResolvedValue(buildSpacesResponse(['default']));
      mockWatchlistGet.mockRejectedValue(new Error('Saved object not found'));

      await callInstall(aiFeatures);

      expect(mockBuiltInIndexSourceCreate).toHaveBeenCalledTimes(1);
      expect(mockBuiltInIndexSourceCreate).toHaveBeenCalledWith('ai-policy-findings');
      expect(mockEntitySourceCreate).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'index' })
      );
      expect(mockAddEntitySourceReference).toHaveBeenCalledWith(
        'ai-policy-findings-watchlist-id-default',
        'built-in-source-id'
      );
    });
  });

  it('reserves every prebuilt watchlist name so users cannot take it', () => {
    const names = getPrebuiltWatchlists('default').map((w) => w.name);
    expect(RESERVED_WATCHLIST_NAMES).toEqual(expect.arrayContaining(names));
  });

  it('has no duplicate prebuilt watchlist names', () => {
    const names = getPrebuiltWatchlists('default').map((w) => w.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every prebuilt entity_analytics_integration source has integrations.syncMarkerIndex', () => {
    const integrationSources = getPrebuiltWatchlists('default').flatMap((w) =>
      w.entitySources.filter((source) => source.type === 'entity_analytics_integration')
    );

    expect(integrationSources.length).toBeGreaterThan(0);
    for (const source of integrationSources) {
      expect(source.integrations?.syncMarkerIndex).toBeTruthy();
    }
  });

  it('registers an index template for .entity_analytics.watchlists.*', async () => {
    mockSoClient.find.mockResolvedValue(buildEmptySpacesResponse());
    mockWatchlistGet.mockRejectedValue(new Error('not found'));

    await callInstall();

    expect(mockEsClient.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'entity_analytics_watchlists',
        index_patterns: ['.entity_analytics.watchlists.*'],
      })
    );
  });
});
