/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { fetchGraph } from './fetch_graph';
import { fetchEvents } from './fetch_events_graph';
import { fetchEntityRelationships, fetchEntities } from './fetch_entity_relationships_graph';
import {
  regroupEvents,
  enrichEventDocData,
  regroupRelationships,
  enrichRelationshipDocData,
  enrichEntityRecords,
} from './parse_records';
import { fetchEntityEnrichment } from './fetch_entity_enrichment';
import { fetchOriginEntityRisk } from './fetch_origin_entity_risk';
import { resolveEntitiesIndexName } from './utils';
import type { EventEdge, RelationshipEdge, EntityRecord } from './types';

jest.mock('./fetch_events_graph');
jest.mock('./fetch_entity_relationships_graph');
jest.mock('./parse_records');
jest.mock('./fetch_entity_enrichment');
jest.mock('./fetch_origin_entity_risk');
jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  resolveEntitiesIndexName: jest.fn(),
}));

const mockedFetchEvents = fetchEvents as jest.MockedFunction<typeof fetchEvents>;
const mockedFetchEntityRelationships = fetchEntityRelationships as jest.MockedFunction<
  typeof fetchEntityRelationships
>;
const mockedFetchEntities = fetchEntities as jest.MockedFunction<typeof fetchEntities>;
const mockedFetchEntityEnrichment = fetchEntityEnrichment as jest.MockedFunction<
  typeof fetchEntityEnrichment
>;
const mockedFetchOriginEntityRisk = fetchOriginEntityRisk as jest.MockedFunction<
  typeof fetchOriginEntityRisk
>;
const mockedRegroupEvents = regroupEvents as jest.MockedFunction<typeof regroupEvents>;
const mockedEnrichEventDocData = enrichEventDocData as jest.MockedFunction<
  typeof enrichEventDocData
>;
const mockedRegroupRelationships = regroupRelationships as jest.MockedFunction<
  typeof regroupRelationships
>;
const mockedEnrichRelationshipDocData = enrichRelationshipDocData as jest.MockedFunction<
  typeof enrichRelationshipDocData
>;
const mockedApplyEnrichmentToEntityRecords = enrichEntityRecords as jest.MockedFunction<
  typeof enrichEntityRecords
>;

describe('fetchGraph', () => {
  const esClient = elasticsearchServiceMock.createScopedClusterClient();
  const logger = loggingSystemMock.createLogger();

  const baseParams = {
    esClient,
    logger,
    start: '2024-01-01T00:00:00.000Z',
    end: '2024-01-02T00:00:00.000Z',
    originEventIds: [{ id: 'event-1', isAlert: false }],
    showUnknownTarget: false,
    indexPatterns: ['logs-*'],
    spaceId: 'default',
  };

  const mockEventRecords: EventEdge[] = [
    {
      badge: 1,
      action: 'test-action',
      actorNodeId: 'actor-1',
      actorIdsCount: 1,
      targetNodeId: 'target-1',
      targetIdsCount: 1,
      docs: ['{"id":"doc-1","type":"event"}'],
      isAlert: false,
      isOrigin: true,
      isOriginAlert: false,
      uniqueEventsCount: 1,
      uniqueAlertsCount: 0,
      eventNodeId: 'doc-1',
    },
  ];

  const mockRelationshipRecords: RelationshipEdge[] = [
    {
      badge: 1,
      relationship: 'Owns',
      relationshipNodeId: 'actor-1-Owns',
      actorNodeId: 'actor-1',
      actorIdsCount: 1,
      actorIds: ['actor-1'],
      targetNodeId: 'target-1',
      targetIdsCount: 1,
      targetIds: ['target-1'],
    },
  ];

  beforeEach(() => {
    mockedFetchEvents.mockResolvedValue({
      records: mockEventRecords,
    } as any);
    mockedFetchEntityRelationships.mockResolvedValue({
      columns: [],
      records: mockRelationshipRecords,
    } as any);
    mockedFetchEntities.mockResolvedValue({
      columns: [],
      records: [],
    } as any);
    // Return empty enrichment map by default (no entity store data)
    mockedFetchEntityEnrichment.mockResolvedValue(new Map());
    mockedFetchOriginEntityRisk.mockResolvedValue(new Map());
    // Mock re-grouping functions to pass records through unchanged. The mocked
    // fetchEvents/fetchEntityRelationships return EventEdge/RelationshipEdge-shaped
    // records (rather than the real *EsqlRow inputs) so the test can assert on the
    // final post-regroup shape — cast through unknown to satisfy the signatures.
    mockedRegroupEvents.mockImplementation((records) => records as unknown as EventEdge[]);
    mockedEnrichEventDocData.mockImplementation((events) => events);
    mockedRegroupRelationships.mockImplementation(
      (records) => records as unknown as RelationshipEdge[]
    );
    mockedEnrichRelationshipDocData.mockImplementation((rels) => rels);
    mockedApplyEnrichmentToEntityRecords.mockImplementation((records: EntityRecord[]) => records);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('should call fetchEvents with correct parameters', async () => {
    await fetchGraph(baseParams);

    expect(mockedFetchEvents).toHaveBeenCalledTimes(1);
    expect(mockedFetchEvents).toHaveBeenCalledWith({
      esClient,
      logger,
      start: baseParams.start,
      end: baseParams.end,
      originEventIds: baseParams.originEventIds,
      showUnknownTarget: baseParams.showUnknownTarget,
      indexPatterns: baseParams.indexPatterns,
      spaceId: baseParams.spaceId,
      esQuery: undefined,
      pinnedIds: undefined,
    });
  });

  it('should return events from fetchEvents (re-grouped by type/subtype)', async () => {
    const result = await fetchGraph(baseParams);

    // Re-grouping produces one group per (action, actorType, actorSubType, ...) combination
    expect(result.events).toHaveLength(1);
    expect(result.events[0].action).toBe('test-action');
    expect(result.events[0].isOrigin).toBe(true);
    expect(result.events[0].badge).toBe(1);
  });

  it('should not call fetchEntityRelationships when entityIds is undefined', async () => {
    await fetchGraph(baseParams);

    expect(mockedFetchEntityRelationships).not.toHaveBeenCalled();
  });

  it('should not call fetchEntityRelationships when entityIds is empty', async () => {
    await fetchGraph({ ...baseParams, entityIds: [] });

    expect(mockedFetchEntityRelationships).not.toHaveBeenCalled();
  });

  it('should return empty relationships when entityIds is not provided', async () => {
    const result = await fetchGraph(baseParams);

    // No entityIds → relationshipsPromise resolves to empty → re-grouping returns []
    expect(result.relationships).toHaveLength(0);
  });

  it('should not call fetchEvents when originEventIds is empty and no esQuery', async () => {
    const entityIds = [{ id: 'entity-1', isOrigin: true }];

    await fetchGraph({ ...baseParams, originEventIds: [], entityIds });

    expect(mockedFetchEvents).not.toHaveBeenCalled();
  });

  it('should return empty events when originEventIds is empty and no esQuery', async () => {
    const entityIds = [{ id: 'entity-1', isOrigin: true }];

    const result = await fetchGraph({ ...baseParams, originEventIds: [], entityIds });

    expect(result.events).toHaveLength(0);
  });

  it('should call fetchEvents when originEventIds is empty but esQuery is provided', async () => {
    const esQuery = {
      bool: {
        filter: [{ term: { 'cloud.provider': 'gcp' } }],
        must: [],
        should: [],
        must_not: [],
      },
    };

    await fetchGraph({ ...baseParams, originEventIds: [], esQuery });

    expect(mockedFetchEvents).toHaveBeenCalledTimes(1);
  });

  it('should call fetchEntityRelationships when entityIds are provided', async () => {
    const entityIds = [
      { id: 'entity-1', isOrigin: true },
      { id: 'entity-2', isOrigin: false },
    ];

    (resolveEntitiesIndexName as jest.Mock).mockResolvedValueOnce(
      '.entities.v2.latest.default-00001'
    );

    await fetchGraph({ ...baseParams, entityIds });

    expect(mockedFetchEntityRelationships).toHaveBeenCalledTimes(1);
    expect(mockedFetchEntityRelationships).toHaveBeenCalledWith({
      esClient,
      logger,
      entityIds,
      entityStoreIndexName: '.entities.v2.latest.default-00001',
    });
  });

  it('should return relationships from fetchEntityRelationships (re-grouped by type/subtype)', async () => {
    const entityIds = [{ id: 'entity-1', isOrigin: true }];

    const result = await fetchGraph({ ...baseParams, entityIds });

    // Re-grouping by (actorNodeId, relationship, targetType, targetSubType) — 1 group
    expect(result.relationships).toHaveLength(1);
    expect(result.relationships[0].relationship).toBe('Owns');
    expect(result.relationships[0].badge).toBe(1);
  });

  it('should pass esQuery to fetchEvents when provided', async () => {
    const esQuery = {
      bool: {
        filter: [{ term: { 'cloud.provider': 'gcp' } }],
        must: [],
        should: [],
        must_not: [],
      },
    };

    await fetchGraph({ ...baseParams, esQuery });

    expect(mockedFetchEvents).toHaveBeenCalledWith(expect.objectContaining({ esQuery }));
  });

  it('should log and re-throw when fetchEvents fails', async () => {
    const error = new Error('ESQL query failed');
    mockedFetchEvents.mockRejectedValue(error);

    await expect(fetchGraph(baseParams)).rejects.toThrow('ESQL query failed');
    expect(logger.error).toHaveBeenCalledWith('Failed to fetch events: ESQL query failed');
  });

  it('should log and re-throw when fetchEntityRelationships fails', async () => {
    const entityIds = [{ id: 'entity-1', isOrigin: true }];
    const error = new Error('Connection refused');
    mockedFetchEntityRelationships.mockRejectedValue(error);

    await expect(fetchGraph({ ...baseParams, entityIds })).rejects.toThrow('Connection refused');
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to fetch entity relationships: Connection refused'
    );
  });

  describe('Origin entity risk', () => {
    const entityStoreIndexName = '.entities.v2.latest.default-00001';

    it('fetches the risk of the origin entities only, with the license flag', async () => {
      (resolveEntitiesIndexName as jest.Mock).mockResolvedValueOnce(entityStoreIndexName);

      await fetchGraph({
        ...baseParams,
        entityIds: [
          { id: 'entity-1', isOrigin: true },
          { id: 'entity-2', isOrigin: false },
        ],
        hasEntityResolutionLicense: true,
      });

      expect(mockedFetchOriginEntityRisk).toHaveBeenCalledWith({
        esClient,
        logger,
        originEntityIds: ['entity-1'],
        entityStoreIndexName,
        spaceId: baseParams.spaceId,
        start: baseParams.start,
        end: baseParams.end,
        hasEntityResolutionLicense: true,
      });
    });

    it('defaults the license flag to false and passes no origin without entityIds', async () => {
      await fetchGraph(baseParams);

      expect(mockedFetchOriginEntityRisk).toHaveBeenCalledWith(
        expect.objectContaining({ originEntityIds: [], hasEntityResolutionLicense: false })
      );
    });

    it('merges the origin risk into the enrichment of the origin entity', async () => {
      (resolveEntitiesIndexName as jest.Mock).mockResolvedValueOnce(entityStoreIndexName);
      mockedFetchEntities.mockResolvedValue({
        columns: [],
        records: [{ id: 'entity-1' }, { id: 'entity-2' }],
      } as any);
      mockedFetchEntityEnrichment.mockResolvedValue(
        new Map([
          ['entity-1', { name: 'Origin', riskScore: 40 }],
          ['entity-2', { name: 'Other', riskScore: 10 }],
        ])
      );
      mockedFetchOriginEntityRisk.mockResolvedValue(
        new Map([['entity-1', { riskLevel: 'Moderate' as const, riskScoreChange: 5 }]])
      );

      await fetchGraph({
        ...baseParams,
        originEventIds: [],
        entityIds: [
          { id: 'entity-1', isOrigin: true },
          { id: 'entity-2', isOrigin: false },
        ],
      });

      const enrichmentMap = mockedApplyEnrichmentToEntityRecords.mock.calls[0][1];
      expect(enrichmentMap.get('entity-1')).toEqual({
        name: 'Origin',
        riskScore: 40,
        riskLevel: 'Moderate',
        riskScoreChange: 5,
      });
      expect(enrichmentMap.get('entity-2')).toEqual({ name: 'Other', riskScore: 10 });
    });

    it('does not add an origin entity that is not in the entity store', async () => {
      mockedFetchOriginEntityRisk.mockResolvedValue(
        new Map([['entity-1', { riskLevel: 'High' as const }]])
      );

      await fetchGraph({
        ...baseParams,
        originEventIds: [],
        entityIds: [{ id: 'entity-1', isOrigin: true }],
      });

      const enrichmentMap = mockedApplyEnrichmentToEntityRecords.mock.calls[0][1];
      expect(enrichmentMap.has('entity-1')).toBe(false);
    });
  });

  describe('Pinned IDs', () => {
    it('should pass pinnedIds to fetchEvents when provided', async () => {
      const pinnedIds = ['entity-1', 'entity-2'];

      await fetchGraph({ ...baseParams, pinnedIds });

      expect(mockedFetchEvents).toHaveBeenCalledWith(
        expect.objectContaining({ pinnedIds: ['entity-1', 'entity-2'] })
      );
    });

    it('should pass pinnedIds as undefined to fetchEvents when not provided', async () => {
      await fetchGraph(baseParams);

      expect(mockedFetchEvents).toHaveBeenCalledWith(
        expect.objectContaining({ pinnedIds: undefined })
      );
    });

    it('should pass empty pinnedIds array to fetchEvents when provided as empty', async () => {
      await fetchGraph({ ...baseParams, pinnedIds: [] });

      expect(mockedFetchEvents).toHaveBeenCalledWith(expect.objectContaining({ pinnedIds: [] }));
    });
  });
});
