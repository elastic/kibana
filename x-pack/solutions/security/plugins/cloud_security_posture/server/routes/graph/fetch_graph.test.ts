/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { fetchGraph, MAX_ORIGIN_CARD_ENTITIES } from './fetch_graph';
import { fetchEvents } from './fetch_events_graph';
import { fetchEntityRelationships, fetchEntities } from './fetch_entity_relationships_graph';
import {
  regroupEvents,
  enrichEventDocData,
  regroupRelationships,
  enrichRelationshipDocData,
  enrichEntityRecords,
} from './parse_records';
import { fetchEntityEnrichment, type EntityEnrichmentFields } from './fetch_entity_enrichment';
import { fetchOriginEntityRisk } from './fetch_origin_entity_risk';
import { resolveEntitiesIndexName } from './utils';
import type { EventEdge, RelationshipEdge, EntityRecord, GraphAiSummary } from './types';

jest.mock('./fetch_events_graph');
jest.mock('./fetch_entity_relationships_graph');
jest.mock('./parse_records');
jest.mock('./fetch_entity_enrichment');
jest.mock('./fetch_origin_entity_risk', () => ({
  ...jest.requireActual('./fetch_origin_entity_risk'),
  fetchOriginEntityRisk: jest.fn(),
}));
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

    it('fetches the risk of the origin entities only, with the mode and details flags', async () => {
      (resolveEntitiesIndexName as jest.Mock).mockResolvedValueOnce(entityStoreIndexName);
      mockedFetchEntities.mockResolvedValue({
        columns: [],
        records: [{ id: 'entity-1' }, { id: 'entity-2' }],
      } as any);

      await fetchGraph({
        ...baseParams,
        entityIds: [
          { id: 'entity-1', isOrigin: true },
          { id: 'entity-2', isOrigin: false },
        ],
        isResolvedMode: true,
        includeOriginDetails: true,
      });

      expect(mockedFetchOriginEntityRisk).toHaveBeenCalledWith({
        esClient,
        logger,
        originEntityIds: ['entity-1'],
        entityStoreIndexName,
        spaceId: baseParams.spaceId,
        start: baseParams.start,
        projectRouting: undefined,
        isResolvedMode: true,
        includeDetails: true,
      });
    });

    it('passes the CPS routing so the reference scores stay on the local project', async () => {
      await fetchGraph({ ...baseParams, projectRouting: '_alias:*' });

      expect(mockedFetchOriginEntityRisk).toHaveBeenCalledWith(
        expect.objectContaining({ projectRouting: '_alias:*' })
      );
    });

    it('fetches the risk of the origin event actors, not their targets', async () => {
      mockedFetchEvents.mockResolvedValue({
        columns: [],
        records: [
          { actorEntityId: 'actor-1', targetEntityId: 'target-1', isOrigin: true },
          { actorEntityId: 'actor-2', targetEntityId: 'target-1', isOrigin: false },
        ],
      } as any);
      mockedFetchEntityRelationships.mockResolvedValue({ columns: [], records: [] } as any);

      await fetchGraph({
        ...baseParams,
        originEventIds: [{ id: 'event-1', isAlert: false }],
      });

      expect(mockedFetchOriginEntityRisk).toHaveBeenCalledWith(
        expect.objectContaining({ originEntityIds: ['actor-1'] })
      );
    });

    it('merges the risk into the enrichment of the origin event actor', async () => {
      mockedFetchEvents.mockResolvedValue({
        columns: [],
        records: [{ actorEntityId: 'actor-1', targetEntityId: 'target-1', isOrigin: true }],
      } as any);
      mockedFetchEntityRelationships.mockResolvedValue({ columns: [], records: [] } as any);
      mockedFetchEntityEnrichment.mockResolvedValue(
        new Map([
          ['actor-1', { name: 'Actor', riskScore: 70 }],
          ['target-1', { name: 'Target', riskScore: 10 }],
        ])
      );
      mockedFetchOriginEntityRisk.mockResolvedValue(
        new Map([
          [
            'actor-1',
            {
              riskLevel: 'High' as const,
              reference: { score: 58, at: '2024-01-01T00:00:00.000Z' },
            },
          ],
        ])
      );

      await fetchGraph({
        ...baseParams,
        originEventIds: [{ id: 'event-1', isAlert: false }],
      });

      const enrichmentMap: Map<string, EntityEnrichmentFields> =
        mockedEnrichEventDocData.mock.calls[0][1];
      expect(enrichmentMap.get('actor-1')).toEqual({
        name: 'Actor',
        riskScore: 70,
        riskLevel: 'High',
        riskScoreChange: 12,
        riskScoreChangeSince: '2024-01-01T00:00:00.000Z',
      });
      expect(enrichmentMap.get('target-1')).toEqual({ name: 'Target', riskScore: 10 });
    });

    it('defaults to single mode without details and passes no origin without entityIds', async () => {
      await fetchGraph(baseParams);

      expect(mockedFetchOriginEntityRisk).toHaveBeenCalledWith(
        expect.objectContaining({
          originEntityIds: [],
          isResolvedMode: false,
          includeDetails: false,
        })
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
        new Map([
          [
            'entity-1',
            {
              groupRiskScore: 45,
              riskLevel: 'Moderate' as const,
              reference: { score: 40, at: '2024-01-01T00:00:00.000Z' },
            },
          ],
        ])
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
        riskScore: 45,
        riskLevel: 'Moderate',
        riskScoreChange: 5,
        riskScoreChangeSince: '2024-01-01T00:00:00.000Z',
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

  describe('Origin entity AI summary', () => {
    const originId = 'user:origin@corp';
    const otherId = 'user:other@corp';
    const aiSummary: GraphAiSummary = { text: 'summary' };
    const entityIds = [
      { id: otherId, isOrigin: false },
      { id: originId, isOrigin: true },
    ];

    const buildEnrichment = (): Map<string, EntityEnrichmentFields> =>
      new Map([
        [originId, { name: 'Origin', type: 'user' }],
        [otherId, { name: 'Other', type: 'user' }],
      ]);

    const enrichmentMapPassedDownstream = (): Map<string, EntityEnrichmentFields> =>
      mockedEnrichEventDocData.mock.calls[0][1];

    // Flushes pending promise callbacks so "was it called yet?" assertions are meaningful.
    const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

    beforeEach(() => {
      mockedFetchEntities.mockResolvedValue({
        columns: [],
        records: [{ id: originId }, { id: otherId }],
      } as any);
      mockedFetchEntityEnrichment.mockImplementation(async () => buildEnrichment());
    });

    it('reads the summary for the first origin entity only and attaches it to that entity', async () => {
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, entityIds, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(aiSummaryReader).toHaveBeenCalledWith(originId);
      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.get(originId)).toEqual({
        name: 'Origin',
        type: 'user',
        aiSummary,
      });
      expect(enrichmentMap.get(otherId)?.aiSummary).toBeUndefined();
      expect(enrichmentMap.get(otherId)).not.toHaveProperty('aiSummary');
    });

    it('picks the first origin entity when several are marked as origin', async () => {
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({
        ...baseParams,
        entityIds: [
          { id: otherId, isOrigin: false },
          { id: originId, isOrigin: true },
          { id: 'user:second-origin@corp', isOrigin: true },
        ],
        aiSummaryReader,
      });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(aiSummaryReader).toHaveBeenCalledWith(originId);
    });

    it('does not attach anything when the reader finds no summary', async () => {
      const aiSummaryReader = jest.fn().mockResolvedValue(undefined);

      await fetchGraph({ ...baseParams, entityIds, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(enrichmentMapPassedDownstream().get(originId)).not.toHaveProperty('aiSummary');
    });

    it('does not attach a summary to an origin entity that is not in the entity store', async () => {
      mockedFetchEntityEnrichment.mockImplementation(
        async () => new Map([[otherId, { name: 'Other', type: 'user' }]])
      );
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, entityIds, aiSummaryReader });

      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.has(originId)).toBe(false);
      expect(enrichmentMap.get(otherId)).not.toHaveProperty('aiSummary');
    });

    it('does not attach or read anything without a reader', async () => {
      await fetchGraph({ ...baseParams, entityIds });

      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.get(originId)).not.toHaveProperty('aiSummary');
      expect(enrichmentMap.get(otherId)).not.toHaveProperty('aiSummary');
    });

    it('never calls the reader when there is no origin entity and no origin event actor', async () => {
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({
        ...baseParams,
        entityIds: [{ id: otherId, isOrigin: false }],
        aiSummaryReader,
      });
      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).not.toHaveBeenCalled();
    });

    it('still resolves the graph, and warns without the entity id, when the reader rejects', async () => {
      const aiSummaryReader = jest.fn().mockRejectedValue(new Error('read failed'));

      await expect(fetchGraph({ ...baseParams, entityIds, aiSummaryReader })).resolves.toEqual(
        expect.objectContaining({ events: expect.any(Array) })
      );

      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.get(originId)).not.toHaveProperty('aiSummary');
      expect(logger.warn).toHaveBeenCalledWith('Failed to read entity AI summary: read failed');
      expect(JSON.stringify(jest.mocked(logger.warn).mock.calls)).not.toContain(originId);
    });

    it('still resolves the graph when the reader throws synchronously', async () => {
      const aiSummaryReader = jest.fn(() => {
        throw new Error('client construction failed');
      });

      await expect(fetchGraph({ ...baseParams, entityIds, aiSummaryReader })).resolves.toEqual(
        expect.objectContaining({ events: expect.any(Array) })
      );

      expect(enrichmentMapPassedDownstream().get(originId)).not.toHaveProperty('aiSummary');
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to read entity AI summary: client construction failed'
      );
    });

    it.each([
      ['the reader resolves first', 'reader'],
      ['the enrichment resolves first', 'enrichment'],
    ] as const)(
      'runs the reader concurrently with the enrichment fetch (%s)',
      async (_label, resolvesFirst) => {
        let resolveEnrichment: (map: Map<string, EntityEnrichmentFields>) => void = () => {};
        let resolveReader: (value: GraphAiSummary | undefined) => void = () => {};
        mockedFetchEntityEnrichment.mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveEnrichment = resolve;
            })
        );
        const aiSummaryReader = jest.fn(
          () =>
            new Promise<GraphAiSummary | undefined>((resolve) => {
              resolveReader = resolve;
            })
        );

        const pending = fetchGraph({ ...baseParams, entityIds, aiSummaryReader });
        await flushPromises();

        // Both were started before either resolved.
        expect(mockedFetchEntityEnrichment).toHaveBeenCalledTimes(1);
        expect(aiSummaryReader).toHaveBeenCalledTimes(1);

        if (resolvesFirst === 'reader') {
          resolveReader(aiSummary);
          await flushPromises();
          resolveEnrichment(buildEnrichment());
        } else {
          resolveEnrichment(buildEnrichment());
          await flushPromises();
          resolveReader(aiSummary);
        }
        await pending;

        expect(enrichmentMapPassedDownstream().get(originId)?.aiSummary).toEqual(aiSummary);
      }
    );
  });

  describe('Origin event actors AI summary', () => {
    const actorId = 'user:actor@corp';
    const secondActorId = 'user:second-actor@corp';
    const nonOriginActorId = 'user:non-origin-actor@corp';
    const targetId = 'host:target@corp';
    const aiSummary: GraphAiSummary = { text: 'summary' };

    const eventRow = ({
      actorEntityId,
      isOrigin,
      isOriginAlert = false,
    }: {
      actorEntityId: string | string[];
      isOrigin: boolean;
      isOriginAlert?: boolean;
    }) => ({ actorEntityId, targetEntityId: targetId, isOrigin, isOriginAlert });

    const mockEventRows = (rows: Array<ReturnType<typeof eventRow>>) =>
      mockedFetchEvents.mockResolvedValue({ columns: [], records: rows } as any);

    const mockEnrichmentOf = (ids: string[]) =>
      mockedFetchEntityEnrichment.mockImplementation(
        async () =>
          new Map<string, EntityEnrichmentFields>(ids.map((id) => [id, { name: id, type: 'user' }]))
      );

    const enrichmentMapPassedDownstream = (): Map<string, EntityEnrichmentFields> =>
      mockedEnrichEventDocData.mock.calls[0][1];

    beforeEach(() => {
      mockedFetchEntities.mockResolvedValue({ columns: [], records: [] } as any);
      mockedFetchEntityRelationships.mockResolvedValue({ columns: [], records: [] } as any);
    });

    it('reads the summary of the origin event actor and attaches it to that entity only', async () => {
      mockEventRows([eventRow({ actorEntityId: actorId, isOrigin: true })]);
      mockEnrichmentOf([actorId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(aiSummaryReader).toHaveBeenCalledWith(actorId);
      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.get(actorId)).toEqual({ name: actorId, type: 'user', aiSummary });
      expect(enrichmentMap.get(targetId)).not.toHaveProperty('aiSummary');
    });

    it('reads the summary of every origin event actor, including multi-value actors', async () => {
      mockEventRows([eventRow({ actorEntityId: [actorId, secondActorId], isOrigin: true })]);
      mockEnrichmentOf([actorId, secondActorId, targetId]);
      const aiSummaryReader = jest.fn(async (id: string) => ({ text: `summary of ${id}` }));

      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(2);
      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.get(actorId)?.aiSummary).toEqual({ text: `summary of ${actorId}` });
      expect(enrichmentMap.get(secondActorId)?.aiSummary).toEqual({
        text: `summary of ${secondActorId}`,
      });
    });

    it('does not read the actor of a non-origin event', async () => {
      mockEventRows([
        eventRow({ actorEntityId: actorId, isOrigin: true }),
        eventRow({ actorEntityId: nonOriginActorId, isOrigin: false }),
      ]);
      mockEnrichmentOf([actorId, nonOriginActorId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(aiSummaryReader).toHaveBeenCalledWith(actorId);
      expect(enrichmentMapPassedDownstream().get(nonOriginActorId)).not.toHaveProperty('aiSummary');
    });

    it('reads the summary of the actor of an origin alert', async () => {
      // An alert is an origin event too: `isOriginAlert` is only set together with `isOrigin`.
      mockEventRows([
        eventRow({ actorEntityId: actorId, isOrigin: true, isOriginAlert: true }),
        eventRow({ actorEntityId: nonOriginActorId, isOrigin: false }),
      ]);
      mockEnrichmentOf([actorId, nonOriginActorId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({
        ...baseParams,
        originEventIds: [{ id: 'alert-1', isAlert: true }],
        aiSummaryReader,
      });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(aiSummaryReader).toHaveBeenCalledWith(actorId);
      expect(enrichmentMapPassedDownstream().get(actorId)?.aiSummary).toEqual(aiSummary);
    });

    it('never reads the target of an origin event', async () => {
      mockEventRows([eventRow({ actorEntityId: actorId, isOrigin: true })]);
      mockEnrichmentOf([actorId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).not.toHaveBeenCalledWith(targetId);
    });

    it('does not add an entry for an origin event actor that is not in the entity store', async () => {
      mockEventRows([
        eventRow({ actorEntityId: actorId, isOrigin: true }),
        eventRow({ actorEntityId: secondActorId, isOrigin: true }),
      ]);
      mockEnrichmentOf([actorId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, aiSummaryReader });

      // The read runs concurrently with the enrichment, so store membership is not known yet:
      // the reader is called, but a summary is only ever merged into an existing entry.
      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.has(secondActorId)).toBe(false);
      expect(enrichmentMap.get(actorId)?.aiSummary).toEqual(aiSummary);
    });

    it('ignores empty actor ids', async () => {
      mockEventRows([eventRow({ actorEntityId: ['', actorId], isOrigin: true })]);
      mockEnrichmentOf([actorId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(1);
      expect(aiSummaryReader).toHaveBeenCalledWith(actorId);
    });

    it(`reads at most ${MAX_ORIGIN_CARD_ENTITIES} summaries, in insertion order`, async () => {
      const actorIds = Array.from(
        { length: MAX_ORIGIN_CARD_ENTITIES + 5 },
        (_, index) => `user:actor-${index}@corp`
      );
      mockEventRows([eventRow({ actorEntityId: actorIds, isOrigin: true })]);
      mockEnrichmentOf([...actorIds, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({ ...baseParams, aiSummaryReader });

      expect(aiSummaryReader).toHaveBeenCalledTimes(MAX_ORIGIN_CARD_ENTITIES);
      expect(aiSummaryReader.mock.calls.map(([id]) => id)).toEqual(
        actorIds.slice(0, MAX_ORIGIN_CARD_ENTITIES)
      );
    });

    it('reads the summaries concurrently', async () => {
      mockEventRows([eventRow({ actorEntityId: [actorId, secondActorId], isOrigin: true })]);
      mockEnrichmentOf([actorId, secondActorId, targetId]);
      const resolvers: Array<(value: GraphAiSummary | undefined) => void> = [];
      const aiSummaryReader = jest.fn(
        () =>
          new Promise<GraphAiSummary | undefined>((resolve) => {
            resolvers.push(resolve);
          })
      );

      const pending = fetchGraph({ ...baseParams, aiSummaryReader });
      await new Promise((resolve) => setImmediate(resolve));

      // Both reads were started before either resolved.
      expect(aiSummaryReader).toHaveBeenCalledTimes(2);
      resolvers.forEach((resolve) => resolve(aiSummary));
      await pending;
    });

    it('keeps the other actor summary and the graph when one read rejects or throws', async () => {
      mockEventRows([
        eventRow({ actorEntityId: [actorId, secondActorId, 'user:third@corp'], isOrigin: true }),
      ]);
      mockEnrichmentOf([actorId, secondActorId, 'user:third@corp', targetId]);
      const aiSummaryReader = jest.fn((id: string): Promise<GraphAiSummary | undefined> => {
        if (id === actorId) return Promise.reject(new Error('read failed'));
        if (id === secondActorId) throw new Error('client construction failed');
        return Promise.resolve(aiSummary);
      });

      await expect(fetchGraph({ ...baseParams, aiSummaryReader })).resolves.toEqual(
        expect.objectContaining({ events: expect.any(Array) })
      );

      const enrichmentMap = enrichmentMapPassedDownstream();
      expect(enrichmentMap.get(actorId)).not.toHaveProperty('aiSummary');
      expect(enrichmentMap.get(secondActorId)).not.toHaveProperty('aiSummary');
      expect(enrichmentMap.get('user:third@corp')?.aiSummary).toEqual(aiSummary);
      expect(logger.warn).toHaveBeenCalledWith('Failed to read entity AI summary: read failed');
      expect(JSON.stringify(jest.mocked(logger.warn).mock.calls)).not.toContain(actorId);
    });

    it('reads nothing without a reader', async () => {
      mockEventRows([eventRow({ actorEntityId: actorId, isOrigin: true })]);
      mockEnrichmentOf([actorId, targetId]);

      await fetchGraph({ ...baseParams });

      expect(enrichmentMapPassedDownstream().get(actorId)).not.toHaveProperty('aiSummary');
    });

    it('reads both the origin entity and the origin event actors, once each', async () => {
      const originEntityId = 'user:origin@corp';
      mockEventRows([eventRow({ actorEntityId: [actorId, originEntityId], isOrigin: true })]);
      mockedFetchEntities.mockResolvedValue({
        columns: [],
        records: [{ id: originEntityId }],
      } as any);
      mockEnrichmentOf([actorId, originEntityId, targetId]);
      const aiSummaryReader = jest.fn().mockResolvedValue(aiSummary);

      await fetchGraph({
        ...baseParams,
        entityIds: [{ id: originEntityId, isOrigin: true }],
        aiSummaryReader,
      });

      expect(aiSummaryReader.mock.calls.map(([id]) => id)).toEqual([originEntityId, actorId]);
    });
  });
});
