/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { EntityType } from '../../../common/domain/definitions/entity_schema';
import { collectEntityMetadata, getFleetPackageNames, toSourceKind } from './entity_metadata';

const columnsOf = (names: string[]) => names.map((name) => ({ name, type: 'long' }));

// A source and the group of its entity, as the query's TOP lists them: `<source length>:<source><group>`.
const tupleOf = (source: string, group: string) => `${Array.from(source).length}:${source}${group}`;

describe('toSourceKind', () => {
  const packages = new Set(['okta', 'system']);

  it('uses the first dotted chunk to find the package', () => {
    expect(toSourceKind('okta', packages)).toBe('integration');
    expect(toSourceKind('system.auth', packages)).toBe('integration');
    expect(toSourceKind('my_app.audit', packages)).toBe('custom');
  });
});

describe('getFleetPackageNames', () => {
  it('keeps only packages managed by fleet', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.getIndexTemplate.mockResolvedValue({
      index_templates: [
        { index_template: { _meta: { managed_by: 'fleet', package: { name: 'okta' } } } },
        { index_template: { _meta: { managed_by: 'other', package: { name: 'x' } } } },
        { index_template: {} },
      ],
    } as never);

    const signal = new AbortController().signal;

    await expect(getFleetPackageNames(esClient, loggerMock.create(), signal)).resolves.toEqual(
      new Set(['okta'])
    );
    expect(esClient.indices.getIndexTemplate).toHaveBeenCalledWith(expect.anything(), { signal });
  });

  it('returns an empty set and warns when the lookup fails', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.getIndexTemplate.mockRejectedValue(new Error('forbidden'));
    const logger = loggerMock.create();

    await expect(
      getFleetPackageNames(esClient, logger, new AbortController().signal)
    ).resolves.toEqual(new Set());
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('forbidden'));
  });
});

describe('collectEntityMetadata', () => {
  const signal = new AbortController().signal;
  const run = (
    esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>,
    entityType: EntityType,
    deadline = Date.now() + 9 * 60_000
  ) =>
    collectEntityMetadata({
      esClient,
      index: 'idx',
      namespace: 'default',
      entityType,
      totalEntities: 10,
      groupSizes: [{ size: 2, groups: 3 }],
      fleetPackages: new Set(),
      signal,
      deadline,
    });

  const clientWith = (
    esql: (query: string) => {
      columns: Array<{ name: string; type: string }>;
      values: unknown[][];
      is_partial?: boolean;
    },
    search: (params: Record<string, unknown>) => unknown = () => ({ aggregations: {} })
  ) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockImplementation((async ({ query }: { query: string }) =>
      esql(query)) as never);
    esClient.search.mockImplementation((async (params: Record<string, unknown>) =>
      search(params)) as never);
    return esClient;
  };

  it('pairs sources that share a value and counts the values already linked', async () => {
    const esClient = clientWith((query) => {
      if (query.includes('TOP(')) {
        return {
          columns: columnsOf(['v', 'srcs', 'sourceGroups']),
          values: [
            ['a@x.io', 2, [tupleOf('okta', 'g1'), tupleOf('azure', 'g1')]],
            ['b@x.io', 2, [tupleOf('azure', 'g1'), tupleOf('okta', 'g2')]],
            ['c@x.io', 3, [tupleOf('azure', 'g3'), tupleOf('okta', 'g3'), tupleOf('aws', 'g3')]],
            // azure and okta resolved together, aws still apart
            ['d@x.io', 3, [tupleOf('azure', 'g4'), tupleOf('okta', 'g4'), tupleOf('aws', 'g5')]],
          ],
        };
      }
      return { columns: [], values: [] };
    });

    const { metadata } = await run(esClient, 'user');

    const pairs = metadata.unlinkedDuplicates.sameValueAcrossSources!;
    expect(pairs).toContainEqual({
      sourceA: 'azure',
      sourceB: 'okta',
      field: 'user.email',
      sharedValues: 4,
      alreadyLinked: 3,
    });
    // aws is linked to the others only for c@x.io; d@x.io has it in a group of its own
    expect(pairs).toContainEqual({
      sourceA: 'aws',
      sourceB: 'azure',
      field: 'user.email',
      sharedValues: 2,
      alreadyLinked: 1,
    });
    expect(pairs.length).toBeLessThanOrEqual(10);
    expect(esClient.esql.query.mock.calls.every(([params]) => !/VALUES\(/.test(params.query))).toBe(
      true
    );
  });

  it('keeps a source that contains the separator, a colon or a multi-byte character', async () => {
    const esClient = clientWith((query) =>
      query.includes('TOP(')
        ? {
            columns: columnsOf(['v', 'srcs', 'sourceGroups']),
            values: [
              [
                'a@x.io',
                3,
                [tupleOf('team\u241fokta', 'g1'), tupleOf('a:b', 'g1'), tupleOf('é😀', 'g2')],
              ],
            ],
          }
        : { columns: [], values: [] }
    );

    const { metadata } = await run(esClient, 'user');

    const pairs = metadata.unlinkedDuplicates.sameValueAcrossSources!;
    expect(pairs).toContainEqual(
      expect.objectContaining({ sourceA: 'a:b', sourceB: 'team\u241fokta', alreadyLinked: 1 })
    );
    expect(pairs).toContainEqual(
      expect.objectContaining({ sourceA: 'a:b', sourceB: 'é😀', alreadyLinked: 0 })
    );
    expect(pairs.some((pair) => pair.sourceA === 'team' || pair.sourceB === 'team')).toBe(false);
  });

  it('leaves a part out when ES|QL returns partial results', async () => {
    const esClient = clientWith(
      () => ({ columns: columnsOf(['entities']), values: [[1]], is_partial: true }),
      () => ({ aggregations: { sources: { buckets: [{ key: 'okta', doc_count: 9 }] } } })
    );

    const { sourceStates, metadata } = await run(esClient, 'service');

    expect(sourceStates[0]).not.toHaveProperty('targets');
    expect(metadata.collection).toEqual([
      expect.objectContaining({ part: 'sourceResolution', outcome: 'failed' }),
      expect.objectContaining({ part: 'relationshipListLengths', outcome: 'complete' }),
    ]);
  });

  it('runs the duplicate and identifier parts only for the types they apply to', async () => {
    const esClient = clientWith(() => ({ columns: [], values: [] }));

    const generic = await run(esClient, 'generic');
    expect(generic.metadata.collection.map((entry) => entry.part)).toEqual([
      'sourceResolution',
      'relationshipListLengths',
    ]);
    expect(generic.metadata.identifiers).toBeUndefined();

    const host = await run(esClient, 'host');
    expect(host.metadata.collection.map((entry) => entry.part)).toEqual([
      'sameIdDifferentCase',
      'primaryIdentifier',
      'sourceResolution',
      'relationshipListLengths',
    ]);
  });

  it('reads the primary identifier per source and in total', async () => {
    const esClient = clientWith(
      () => ({ columns: [], values: [] }),
      (params) =>
        params.runtime_mappings
          ? {
              aggregations: {
                overall: { buckets: [{ key: 'host.id', doc_count: 8 }] },
                bySource: {
                  buckets: [
                    {
                      key: 'okta',
                      doc_count: 8,
                      identifiers: { buckets: [{ key: 'host.id', doc_count: 8 }] },
                    },
                  ],
                },
              },
            }
          : {
              aggregations: {
                sources: { buckets: [{ key: 'okta', doc_count: 8 }] },
              },
            }
    );

    const { metadata, sourceStates } = await run(esClient, 'host');

    expect(metadata.identifiers).toEqual({
      byPrimaryIdentifier: [{ identifier: 'host.id', entities: 8 }],
    });
    expect(sourceStates[0].byPrimaryIdentifier).toEqual([{ identifier: 'host.id', entities: 8 }]);
  });

  it('names the fields a local user id is built from', async () => {
    const scripts: string[] = [];
    const esClient = clientWith(
      () => ({ columns: [], values: [] }),
      (params) => {
        const mappings = params.runtime_mappings as
          | { primary_identifier: { script: { source: string } } }
          | undefined;
        if (mappings) {
          scripts.push(mappings.primary_identifier.script.source);
        }
        return { aggregations: {} };
      }
    );

    await run(esClient, 'user');

    expect(scripts[0]).not.toContain("emit('local')");
    expect(scripts[0]).toContain("name + '@' + h + '@local'");
    expect(scripts[0]).toContain("emit('user.name@host.id')");
  });

  it('adds targets and standalone to each source when the resolution part completes', async () => {
    const esClient = clientWith(
      (query) =>
        query.includes('INLINE STATS')
          ? {
              columns: columnsOf(['entities', 'entity.source', 'role']),
              values: [
                [3, 'okta', 'target'],
                [4, 'okta', 'standalone'],
              ],
            }
          : { columns: [], values: [] },
      () => ({ aggregations: { sources: { buckets: [{ key: 'okta', doc_count: 9 }] } } })
    );

    const { sourceStates } = await run(esClient, 'service');

    expect(sourceStates[0]).toMatchObject({ source: 'okta', targets: 3, standalone: 4 });
  });

  it('asks only for the reported sources and reports zero for one with no resolution rows', async () => {
    const queries: string[] = [];
    const esClient = clientWith(
      (query) => {
        queries.push(query);
        return {
          columns: columnsOf(['entities', 'entity.source', 'role']),
          values: [[3, 'okta', 'target']],
        };
      },
      () => ({
        aggregations: {
          sources: {
            buckets: [
              { key: 'okta', doc_count: 3 },
              { key: 'say "hi"', doc_count: 1 },
            ],
          },
        },
      })
    );

    const { sourceStates } = await run(esClient, 'service');

    expect(queries[0]).toContain('entity.source IN ("okta", "say \\"hi\\"")');
    expect(sourceStates.find((state) => state.source === 'say "hi"')).toMatchObject({
      targets: 0,
      standalone: 0,
    });
  });

  it('does not query resolution when there are no sources', async () => {
    const esClient = clientWith(() => ({ columns: [], values: [] }));

    const { metadata } = await run(esClient, 'service');

    expect(esClient.esql.query).not.toHaveBeenCalled();
    expect(metadata.collection).toEqual([
      expect.objectContaining({ part: 'sourceResolution', outcome: 'complete' }),
      expect.objectContaining({ part: 'relationshipListLengths', outcome: 'complete' }),
    ]);
  });

  it('leaves targets and standalone out when the resolution part fails', async () => {
    const esClient = clientWith(
      () => {
        throw new Error('no INLINE STATS');
      },
      () => ({ aggregations: { sources: { buckets: [{ key: 'okta', doc_count: 9 }] } } })
    );

    const { sourceStates, metadata } = await run(esClient, 'service');

    expect(sourceStates[0]).not.toHaveProperty('targets');
    expect(sourceStates[0]).not.toHaveProperty('standalone');
    expect(metadata.collection).toEqual([
      expect.objectContaining({ part: 'sourceResolution', outcome: 'failed' }),
      expect.objectContaining({ part: 'relationshipListLengths', outcome: 'complete' }),
    ]);
  });

  it('counts the entities first seen in the last 7 days', async () => {
    const esClient = clientWith(
      () => ({ columns: [], values: [] }),
      () => ({ aggregations: { activity: { buckets: { firstSeenLast7d: { doc_count: 4 } } } } })
    );

    const { metadata } = await run(esClient, 'service');

    expect(metadata.activity.firstSeenLast7d).toBe(4);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        aggs: expect.objectContaining({
          activity: {
            filters: {
              filters: expect.objectContaining({
                firstSeenLast7d: {
                  range: { 'entity.lifecycle.first_seen': { gte: 'now-7d', lte: 'now' } },
                },
              }),
            },
          },
        }),
      }),
      expect.anything()
    );
  });

  describe('relationship list lengths', () => {
    const withRelationships = (buckets: Record<string, { doc_count: number }>) => () => ({
      aggregations: { relationships: { buckets } },
    });
    const lengthColumns = (rel: string) =>
      ['total', 'p50', 'p95', 'p99', 'max'].map((stat) => `${rel}_${stat}`);

    it('adds how many ids the entities hold for each relationship type that has any', async () => {
      const queries: string[] = [];
      const esClient = clientWith(
        (query) => {
          queries.push(query);
          return {
            columns: columnsOf([...lengthColumns('communicates_with'), ...lengthColumns('owns')]),
            values: [[113, 50, 59, 59.8, 60, 1, 1, 1, 1, 1]],
          };
        },
        withRelationships({ communicates_with: { doc_count: 3 }, owns: { doc_count: 1 } })
      );

      const { metadata } = await run(esClient, 'generic');

      const { relationships } = metadata.enrichment;
      expect(relationships).toContainEqual({
        type: 'communicates_with',
        entities: 3,
        links: { total: 113, p50: 50, p95: 59, p99: 59.8, max: 60 },
      });
      expect(relationships).toContainEqual({
        type: 'owns',
        entities: 1,
        links: { total: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      });
      // A type that no entity holds is reported as zeros and left out of the query.
      expect(relationships).toContainEqual({
        type: 'supervises',
        entities: 0,
        links: { total: 0, p50: 0, p95: 0, p99: 0, max: 0 },
      });
      expect(queries).toHaveLength(1);
      expect(queries[0]).toContain('entity.EngineMetadata.Type == "generic"');
      expect(queries[0]).toContain(
        'communicates_with_n = MV_COUNT(entity.relationships.communicates_with.ids)'
      );
      expect(queries[0]).not.toContain('supervises');
      expect(metadata.collection).toContainEqual(
        expect.objectContaining({ part: 'relationshipListLengths', outcome: 'complete' })
      );
    });

    it('reports zeros without a query when no entity has a relationship', async () => {
      const esClient = clientWith(() => ({ columns: [], values: [] }));

      const { metadata } = await run(esClient, 'generic');

      expect(esClient.esql.query).not.toHaveBeenCalled();
      expect(metadata.enrichment.relationships).toHaveLength(8);
      metadata.enrichment.relationships.forEach((relationship) =>
        expect(relationship).toMatchObject({
          entities: 0,
          links: { total: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        })
      );
    });

    it.each([
      [
        'returns partial results',
        () => ({
          columns: columnsOf(lengthColumns('owns')),
          values: [[1, 1, 1, 1, 1]],
          is_partial: true,
        }),
      ],
      ['returns no row', () => ({ columns: columnsOf(lengthColumns('owns')), values: [] })],
      [
        'fails',
        () => {
          throw new Error('esql_boom');
        },
      ],
    ])('leaves the lengths out, not zero, when the query %s', async (_, esql) => {
      const esClient = clientWith(esql, withRelationships({ owns: { doc_count: 2 } }));

      const { metadata } = await run(esClient, 'generic');

      expect(metadata.enrichment.relationships).toContainEqual({ type: 'owns', entities: 2 });
      metadata.enrichment.relationships.forEach((relationship) =>
        expect(relationship).not.toHaveProperty('links')
      );
      expect(metadata.collection).toContainEqual(
        expect.objectContaining({ part: 'relationshipListLengths', outcome: 'failed' })
      );
    });

    it('leaves the lengths out when the deadline is too close', async () => {
      const esClient = clientWith(
        () => ({ columns: [], values: [] }),
        withRelationships({ owns: { doc_count: 2 } })
      );

      const { metadata } = await run(esClient, 'generic', Date.now() + 1_000);

      expect(metadata.enrichment.relationships).toContainEqual({ type: 'owns', entities: 2 });
      expect(metadata.collection).toContainEqual(
        expect.objectContaining({ part: 'relationshipListLengths', outcome: 'skipped' })
      );
    });
  });

  it('skips every part when the deadline is too close, and still returns the cheap pass', async () => {
    const esClient = clientWith(() => ({ columns: [], values: [] }));

    const { metadata } = await run(esClient, 'user', Date.now() + 1_000);

    expect(metadata.collection.length).toBeGreaterThan(0);
    expect(metadata.collection.every((entry) => entry.outcome === 'skipped')).toBe(true);
    expect(esClient.esql.query).not.toHaveBeenCalled();
    expect(metadata.totalEntities).toBe(10);
  });
});
