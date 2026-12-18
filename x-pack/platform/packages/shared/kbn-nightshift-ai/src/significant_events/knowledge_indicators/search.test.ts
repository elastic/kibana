/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Feature,
  QueryLink,
  StreamQuery,
  VisualizationLink,
} from '@kbn/significant-events-schema';
import { DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE, searchKnowledgeIndicators } from './search';

function makeFeature(overrides: Partial<Feature> = {}): Feature {
  return {
    id: 'feature-id',
    uuid: 'feature-uuid',
    source_id: 'logs.test',
    type: 'dataset_analysis',
    description: 'Feature description',
    properties: {},
    confidence: 90,
    ...overrides,
  };
}

const noTopology = async () => undefined;

function makeStreamQuery(overrides: Partial<StreamQuery> = {}): StreamQuery {
  return {
    id: 'query-id',
    type: 'match',
    title: 'Query title',
    description: 'Query description',
    esql: { query: 'FROM logs-*' },
    ...overrides,
  };
}

describe('searchKnowledgeIndicators', () => {
  it('returns both features and queries by default', async () => {
    const res = await searchKnowledgeIndicators({
      params: {},
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [makeFeature({ id: 'f1', confidence: 80 })],
      getQueries: async () => [
        {
          query: makeStreamQuery({ id: 'q1', severity_score: 50 }),
          rule_backed: true,
          rule_id: 'rule-1',
          source_id: 'logs.test',
        },
      ],
    });

    expect(res.knowledge_indicators).toHaveLength(2);
    expect(res.knowledge_indicators[0].kind).toBe('feature');
    expect(res.knowledge_indicators[1].kind).toBe('query');
    expect(res.per_page).toBe(DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE);
  });

  it('supports kind=[query] (queries-only)', async () => {
    const getFeatures = jest.fn();
    const getQueries = jest.fn(async (): Promise<QueryLink[]> => [
      {
        query: makeStreamQuery({ id: 'q1' }),
        rule_backed: false,
        rule_id: 'rule-1',
        source_id: 'logs.test',
      },
    ]);

    const res = await searchKnowledgeIndicators({
      params: { kind: ['query'] },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures,
      getQueries,
    });

    expect(getFeatures).not.toHaveBeenCalled();
    expect(getQueries).toHaveBeenCalled();
    expect(res.knowledge_indicators.every((ki) => ki.kind === 'query')).toBe(true);
  });

  describe('visualizations', () => {
    const visualizationLink = (id: string): VisualizationLink => ({
      source_id: 'logs.test',
      visualization: {
        id,
        title: `Chart ${id}`,
        description: 'desc',
        esql: { query: 'FROM logs-* | STATS count = COUNT(*) BY minute = BUCKET(@timestamp, 1m)' },
        chart_type: 'line',
        x: 'minute',
        y: ['count'],
        features: [{ id: 'f1' }],
      },
    });
    const queryLink: QueryLink = {
      query: makeStreamQuery({ id: 'q1' }),
      rule_backed: false,
      rule_id: 'rule-1',
      source_id: 'logs.test',
    };

    it('leaves visualizations out when kind is omitted', async () => {
      const getVisualizations = jest.fn(async () => [visualizationLink('v1')]);

      const res = await searchKnowledgeIndicators({
        params: {},
        getSourceIds: async () => ['logs.test'],
        resolveTopologySeeds: noTopology,
        getFeatures: async () => [],
        getQueries: async () => [queryLink],
        getVisualizations,
      });

      expect(getVisualizations).not.toHaveBeenCalled();
      expect(res.knowledge_indicators.map(({ kind }) => kind)).toEqual(['query']);
    });

    it('returns visualizations when kind names them, after queries', async () => {
      const res = await searchKnowledgeIndicators({
        params: { kind: ['visualization', 'query'] },
        getSourceIds: async () => ['logs.test'],
        resolveTopologySeeds: noTopology,
        getFeatures: async () => [],
        getQueries: async () => [queryLink],
        getVisualizations: async () => [visualizationLink('v2'), visualizationLink('v1')],
      });

      expect(
        res.knowledge_indicators.map((ki) =>
          ki.kind === 'visualization' ? ki.visualization.id : ki.kind
        )
      ).toEqual(['query', 'v1', 'v2']);
    });
  });

  it('supports kind=[feature] (features-only)', async () => {
    const getFeatures = jest.fn(async () => [makeFeature({ id: 'f1' })]);
    const getQueries = jest.fn();

    const res = await searchKnowledgeIndicators({
      params: { kind: ['feature'] },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures,
      getQueries,
    });

    expect(getQueries).not.toHaveBeenCalled();
    expect(res.knowledge_indicators).toHaveLength(1);
    expect(res.knowledge_indicators[0].kind).toBe('feature');
  });

  it('filters requested source_ids against accessible sources', async () => {
    const getFeatures = jest.fn(async () => []);
    const getQueries = jest.fn(async () => []);

    await searchKnowledgeIndicators({
      params: { source_ids: ['logs.allowed', 'logs.denied'] },
      getSourceIds: async () => ['logs.allowed'],
      resolveTopologySeeds: noTopology,
      getFeatures,
      getQueries,
    });

    expect(getFeatures).toHaveBeenCalledTimes(1);
    expect(getFeatures).toHaveBeenCalledWith('logs.allowed', expect.any(Object));
    expect(getQueries).toHaveBeenCalledWith(
      ['logs.allowed'],
      expect.objectContaining({ searchText: undefined })
    );
  });

  it('returns empty when requested source_ids are not accessible', async () => {
    const getFeatures = jest.fn(async () => []);
    const getQueries = jest.fn(async () => []);

    const res = await searchKnowledgeIndicators({
      params: { source_ids: ['logs.missing'] },
      getSourceIds: async () => ['logs.allowed'],
      resolveTopologySeeds: noTopology,
      getFeatures,
      getQueries,
    });

    expect(res.knowledge_indicators).toHaveLength(0);
    expect(getFeatures).not.toHaveBeenCalled();
    expect(getQueries).not.toHaveBeenCalled();
  });

  it('applies per_page to the merged output', async () => {
    const res = await searchKnowledgeIndicators({
      params: { per_page: 2 },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [
        makeFeature({ id: 'f1', confidence: 10 }),
        makeFeature({ id: 'f2', confidence: 20 }),
      ],
      getQueries: async (): Promise<QueryLink[]> =>
        [
          {
            query: makeStreamQuery({ id: 'q1' }),
            rule_backed: true,
            rule_id: 'rule-1',
            source_id: 'logs.test',
          },
          {
            query: makeStreamQuery({ id: 'q2' }),
            rule_backed: true,
            rule_id: 'rule-2',
            source_id: 'logs.test',
          },
        ] as QueryLink[],
    });

    expect(res.knowledge_indicators).toHaveLength(2);
    expect(res).toMatchObject({
      page: 1,
      per_page: 2,
      returned: 2,
      total: 4,
      has_more: true,
      next_page: 2,
    });
  });

  it('filters before paginating and returns stable page metadata', async () => {
    const getFeatures = jest.fn(async () => [
      makeFeature({
        id: 'entity-b',
        uuid: 'entity-b-uuid',
        type: 'entity',
        confidence: 90,
      }),
      makeFeature({
        id: 'dataset',
        uuid: 'dataset-uuid',
        type: 'dataset_analysis',
        confidence: 100,
      }),
      makeFeature({
        id: 'entity-a',
        uuid: 'entity-a-uuid',
        type: 'entity',
        confidence: 90,
      }),
    ]);

    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['feature'],
        feature_types: ['entity'],
        page: 2,
        per_page: 1,
      },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures,
      getQueries: async () => [],
    });

    expect(getFeatures).toHaveBeenCalledWith('logs.test', {
      searchText: undefined,
      featureTypes: ['entity'],
      featureIds: undefined,
    });
    expect(res).toEqual({
      knowledge_indicators: [
        expect.objectContaining({
          kind: 'feature',
          feature: expect.objectContaining({ id: 'entity-b' }),
        }),
      ],
      page: 2,
      per_page: 1,
      returned: 1,
      total: 2,
      has_more: false,
      next_page: null,
    });
  });

  it('passes query filters through and excludes non-matching results defensively', async () => {
    const getQueries = jest.fn(async (): Promise<QueryLink[]> => [
      {
        query: makeStreamQuery({ id: 'matching', type: 'match' }),
        rule_backed: true,
        rule_id: 'rule-1',
        source_id: 'logs.test',
      },
      {
        query: makeStreamQuery({ id: 'wrong-rule', type: 'match' }),
        rule_backed: true,
        rule_id: 'rule-2',
        source_id: 'logs.test',
      },
    ]);

    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['query'],
        query_types: ['match'],
        rule_ids: ['rule-1'],
        rule_backed: true,
      },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [],
      getQueries,
    });

    expect(getQueries).toHaveBeenCalledWith(['logs.test'], {
      searchText: undefined,
      queryTypes: ['match'],
      queryIds: undefined,
      ruleIds: ['rule-1'],
      ruleBacked: true,
    });
    expect(res.knowledge_indicators).toHaveLength(1);
    expect(res.total).toBe(1);
  });

  it('matches dependency features by source or target when feature IDs are requested', async () => {
    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['feature'],
        feature_types: ['dependency'],
        feature_ids: ['orders-api'],
      },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [
        makeFeature({
          id: 'orders-api-storage',
          type: 'dependency',
          properties: {
            source: 'orders-api',
            target: 'storage',
            protocol: 'tcp',
          },
        }),
        makeFeature({
          id: 'unrelated-dependency',
          type: 'dependency',
          properties: {
            source: 'users-api',
            target: 'identity',
            protocol: 'http',
          },
        }),
      ],
      getQueries: async () => [],
    });

    expect(res.knowledge_indicators).toEqual([
      expect.objectContaining({
        kind: 'feature',
        feature: expect.objectContaining({ id: 'orders-api-storage' }),
      }),
    ]);
  });

  it('matches entity features by name when connected via a dependency endpoint', async () => {
    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['feature'],
        feature_types: ['dependency', 'entity'],
        feature_ids: ['orders-api'],
      },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [
        makeFeature({
          id: 'orders-api-storage',
          type: 'dependency',
          properties: {
            source: 'orders-api',
            target: 'storage',
            protocol: 'tcp',
          },
        }),
        makeFeature({
          id: 'storage-entity',
          type: 'entity',
          properties: {
            name: 'storage',
            technology: 'redis',
          },
        }),
        makeFeature({
          id: 'unrelated-entity',
          type: 'entity',
          properties: {
            name: 'identity-service',
            technology: 'nodejs',
          },
        }),
      ],
      getQueries: async () => [],
    });

    const ids = res.knowledge_indicators.map((ki) =>
      ki.kind === 'feature' ? ki.feature.id : null
    );
    expect(ids).toContain('orders-api-storage');
    expect(ids).toContain('storage-entity');
    expect(ids).not.toContain('unrelated-entity');
  });

  it('expands entity features when feature_ids seeds a dependency by feature ID', async () => {
    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['feature'],
        feature_types: ['dependency', 'entity'],
        feature_ids: ['frontend-balancereader-http'],
      },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [
        makeFeature({
          id: 'frontend-balancereader-http',
          type: 'dependency',
          properties: { source: 'frontend', target: 'balancereader', protocol: 'http' },
        }),
        makeFeature({
          id: 'balancereader-entity',
          type: 'entity',
          properties: { name: 'balancereader', technology: 'java' },
        }),
        makeFeature({
          id: 'unrelated-entity',
          type: 'entity',
          properties: { name: 'redis-cache', technology: 'redis' },
        }),
      ],
      getQueries: async () => [],
    });

    const ids = res.knowledge_indicators.map((ki) =>
      ki.kind === 'feature' ? ki.feature.id : null
    );
    expect(ids).toContain('frontend-balancereader-http');
    expect(ids).toContain('balancereader-entity');
    expect(ids).not.toContain('unrelated-entity');
  });

  it('includes infrastructure features only when their ID is in feature_ids', async () => {
    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['feature'],
        feature_types: ['infrastructure', 'entity'],
        feature_ids: ['k8s-node-1'],
      },
      getSourceIds: async () => ['logs.test'],
      resolveTopologySeeds: noTopology,
      getFeatures: async () => [
        makeFeature({ id: 'k8s-node-1', type: 'infrastructure', properties: {} }),
        makeFeature({ id: 'k8s-node-2', type: 'infrastructure', properties: {} }),
        makeFeature({ id: 'some-entity', type: 'entity', properties: { name: 'svc' } }),
      ],
      getQueries: async () => [],
    });

    const ids = res.knowledge_indicators.map((ki) =>
      ki.kind === 'feature' ? ki.feature.id : null
    );
    expect(ids).toContain('k8s-node-1');
    expect(ids).not.toContain('k8s-node-2');
    expect(ids).not.toContain('some-entity');
  });

  describe('topology snapshot expansion', () => {
    const dependency = makeFeature({
      id: 'orders-api-storage',
      type: 'dependency',
      properties: { source: 'orders-api', target: 'storage' },
    });
    const storage = makeFeature({
      id: 'storage',
      type: 'entity',
      properties: { name: 'storage', technology: 'redis' },
    });
    const byNameOnly = makeFeature({
      id: 'storage-entity',
      type: 'entity',
      properties: { name: 'storage', technology: 'redis' },
    });
    const unrelated = makeFeature({
      id: 'unrelated-entity',
      type: 'entity',
      properties: { name: 'identity-service' },
    });

    it('filters with topology-expanded ids', async () => {
      const resolveTopologySeeds = jest.fn().mockResolvedValue({
        featureIds: ['orders-api', 'orders-api-storage', 'storage'],
        selectedFeatureUuids: [],
      });
      const getFeatures = jest.fn(async () => [dependency, storage, byNameOnly, unrelated]);

      const res = await searchKnowledgeIndicators({
        params: {
          kind: ['feature'],
          feature_types: ['dependency', 'entity'],
          feature_ids: ['orders-api', 'orders-api'],
        },
        getSourceIds: async () => ['logs.test'],
        getFeatures,
        getQueries: async () => [],
        resolveTopologySeeds,
      });

      expect(resolveTopologySeeds).toHaveBeenCalledWith(['orders-api'], ['logs.test']);
      expect(getFeatures).toHaveBeenCalledWith('logs.test', {
        searchText: undefined,
        featureTypes: ['dependency', 'entity'],
        featureIds: ['orders-api', 'orders-api-storage', 'storage'],
      });
      const ids = res.knowledge_indicators.map((ki) =>
        ki.kind === 'feature' ? ki.feature.id : null
      );
      expect(ids).toEqual(['orders-api-storage', 'storage']);
    });

    it('loads topology-expanded ids in bounded batches', async () => {
      const expandedIds = Array.from({ length: 5_001 }, (_, index) => `feature-${index}`);
      const getFeatures = jest.fn(
        async (_sourceId: string, _options: { featureIds?: string[] }): Promise<Feature[]> => []
      );

      await searchKnowledgeIndicators({
        params: { kind: ['feature'], feature_ids: ['seed'] },
        getSourceIds: async () => ['logs.test'],
        getFeatures,
        getQueries: async () => [],
        resolveTopologySeeds: async () => ({
          featureIds: expandedIds,
          selectedFeatureUuids: [],
        }),
      });

      expect(getFeatures).toHaveBeenCalledTimes(2);
      expect(getFeatures.mock.calls[0][1].featureIds).toHaveLength(5_000);
      expect(getFeatures.mock.calls[1][1].featureIds).toEqual(['feature-5000']);
    });

    it('keeps text fallback seed-scoped', async () => {
      const getFeatures = jest.fn(async () => [dependency]);

      await searchKnowledgeIndicators({
        params: {
          kind: ['feature'],
          search_text: 'orders',
          feature_ids: ['orders-api'],
        },
        getSourceIds: async () => ['logs.test'],
        resolveTopologySeeds: noTopology,
        getFeatures,
        getQueries: async () => [],
      });

      expect(getFeatures).toHaveBeenCalledWith('logs.test', {
        searchText: 'orders',
        featureTypes: undefined,
        featureIds: ['orders-api'],
      });
    });
  });

  it('calls onFeatureFetchError when a stream feature fetch fails', async () => {
    const onFeatureFetchError = jest.fn();

    const res = await searchKnowledgeIndicators({
      params: { kind: ['feature'] },
      onFeatureFetchError,
      getSourceIds: async () => ['logs.bad', 'logs.good'],
      resolveTopologySeeds: noTopology,
      getFeatures: async (sourceId) => {
        if (sourceId === 'logs.bad') {
          throw new Error('boom');
        }
        return [makeFeature({ id: 'ok' })];
      },
      getQueries: async () => [],
    });

    expect(onFeatureFetchError).toHaveBeenCalledTimes(1);
    expect(res.knowledge_indicators).toHaveLength(1);
    expect(res.knowledge_indicators[0].kind).toBe('feature');
  });

  it('keeps a folded row and its connected entities when only a non-representative copy matches feature_ids', async () => {
    const res = await searchKnowledgeIndicators({
      params: {
        kind: ['feature'],
        feature_types: ['dependency', 'entity'],
        feature_ids: ['redis-cache'],
      },
      getSourceIds: async () => ['src-a', 'src-b'],
      resolveTopologySeeds: noTopology,
      getFeatures: async (sourceId) => [
        makeFeature({
          id: 'frontend-redis',
          uuid: `${sourceId}:frontend-redis`,
          source_id: sourceId,
          type: 'dependency',
          confidence: sourceId === 'src-a' ? 90 : 60,
          properties: {
            source: 'frontend',
            target: sourceId === 'src-a' ? 'redis' : 'redis-cache',
          },
        }),
        makeFeature({
          id: 'frontend-entity',
          uuid: `${sourceId}:frontend-entity`,
          source_id: sourceId,
          type: 'entity',
          properties: { name: 'frontend' },
        }),
        makeFeature({
          id: 'unrelated-entity',
          uuid: `${sourceId}:unrelated-entity`,
          source_id: sourceId,
          type: 'entity',
          properties: { name: 'checkout' },
        }),
      ],
      getQueries: async () => [],
    });

    const ids = res.knowledge_indicators.map((ki) =>
      ki.kind === 'feature' ? ki.feature.id : null
    );
    expect(ids).toEqual(expect.arrayContaining(['frontend-redis', 'frontend-entity']));
    expect(ids).not.toContain('unrelated-entity');
    const dependency = res.knowledge_indicators.find(
      (ki) => ki.kind === 'feature' && ki.feature.id === 'frontend-redis'
    );
    expect(dependency).toMatchObject({
      feature: { source_id: 'src-a', sources: ['src-a', 'src-b'] },
    });
  });

  it('ranks the feature held by more sources first on a confidence tie', async () => {
    const res = await searchKnowledgeIndicators({
      params: { kind: ['feature'] },
      getSourceIds: async () => ['src-a', 'src-b'],
      resolveTopologySeeds: noTopology,
      getFeatures: async (sourceId) =>
        [
          makeFeature({ id: 'shared', uuid: `${sourceId}:shared`, source_id: sourceId }),
          makeFeature({ id: 'aaa-local', uuid: 'local', source_id: 'src-a' }),
        ]
          .filter((feature) => feature.source_id === sourceId)
          .map((feature) => ({ ...feature, type: 'technology' })),
      getQueries: async () => [],
    });

    expect(
      res.knowledge_indicators.map((ki) => (ki.kind === 'feature' ? ki.feature.id : ki.kind))
    ).toEqual(['shared', 'aaa-local']);
  });
});
