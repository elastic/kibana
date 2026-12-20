/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EntityRelationships,
  EntityRowsReader,
  GraphEntity,
  GraphReader,
  Relationship,
} from '@kbn/entity-store/server';
import {
  crownJewelJob,
  dailyJob,
  readGraph,
  readReachingGraph,
  sharedPasses,
} from '@kbn/graph-algorithms';
import type { DailyResults, EdgeReader, WholeGraph } from '@kbn/graph-algorithms';
import { newGraphReadStats, toGraphScan, toWholeGraphReader } from './read_whole_graph';
import {
  crownJewelDocuments,
  crownJewelSummary,
  entityDocuments,
  resultsOfWholeGraph,
  runDocument,
  wholeGraphDocuments,
  wholeGraphSummary,
  type GraphJobResults,
} from './write_daily_results';

// A small company. alice and bob are in the admins group, which is local admin on the server, which
// can read the crown jewel bucket: one path, and every link on it is a choke link. carol can read
// the second crown jewel directly. dave has no relationships.
const ENTITIES: GraphEntity[] = [
  { entityId: 'user:alice', subType: 'okta_user' },
  { entityId: 'user:bob', subType: 'okta_user' },
  { entityId: 'user:carol', subType: 'okta_user' },
  { entityId: 'user:dave', subType: 'okta_user' },
  { entityId: 'group:admins', subType: 'ad_group' },
  { entityId: 'host:server', subType: 'host' },
  { entityId: 'bucket:crown', subType: 'bucket', criticality: 'extreme_impact' },
  { entityId: 'bucket:second', subType: 'bucket', criticality: 'extreme_impact' },
  { entityId: 'bucket:plain', subType: 'bucket', criticality: 'low_impact' },
];

const RELATIONSHIPS: Relationship[] = [
  { entityId: 'user:alice', kind: 'member_of', targetEntityId: 'group:admins' },
  { entityId: 'user:bob', kind: 'member_of', targetEntityId: 'group:admins' },
  { entityId: 'group:admins', kind: 'local_admin', targetEntityId: 'host:server' },
  { entityId: 'host:server', kind: 'can_read', targetEntityId: 'bucket:crown' },
  { entityId: 'user:carol', kind: 'can_read', targetEntityId: 'bucket:second' },
  // An end that isn't an entity of the space.
  { entityId: 'user:carol', kind: 'member_of', targetEntityId: 'group:gone' },
];

const pagesOf = async function* <T>(items: readonly T[], pageSize: number) {
  for (let at = 0; at < items.length; at += pageSize) yield items.slice(at, at + pageSize);
};

const readerOf = (
  entities: readonly GraphEntity[] = ENTITIES,
  relationships: readonly Relationship[] = RELATIONSHIPS
): GraphReader => ({
  countEntities: async () => entities.length,
  entities: () => pagesOf(entities, 4),
  relationships: () => pagesOf(relationships, 2),
});

const RUN = { runId: 'run-1', timestamp: '2026-12-10T00:00:00.000Z' };
const RUN_FIELDS = { '@timestamp': RUN.timestamp, calculation_run_id: RUN.runId };

const runJob = async (): Promise<{ graph: WholeGraph; results: DailyResults }> => {
  const read = await readGraph(toWholeGraphReader(readerOf(), newGraphReadStats()));
  if (read.outcome !== 'completed') throw new Error('the graph was not read');
  // The job's own seeds are a test rule that picks one entity in 100: here alice alone is risky.
  const riskSeeds = new Float64Array(read.graph.nodeCount);
  riskSeeds[read.graph.nodes.lookup('user:alice') ?? 0] = 100;
  const job = await dailyJob(read.graph, undefined, { picks: 2, riskSeeds });
  if (job.outcome !== 'completed') throw new Error('the job did not complete');
  return { graph: read.graph, results: job };
};

describe('toWholeGraphReader', () => {
  it('reads the entities as nodes, marks the crown jewels, and drops relationships with a missing end', async () => {
    const stats = newGraphReadStats();
    const read = await readGraph(toWholeGraphReader(readerOf(), stats));

    expect(read.outcome).toBe('completed');
    if (read.outcome !== 'completed') return;
    const { graph } = read;
    expect(graph.nodeCount).toBe(9);
    expect(graph.edgeCount).toBe(5);
    expect([...graph.kinds].sort()).toEqual(['can_read', 'local_admin', 'member_of']);
    expect(graph.nodes.crownJewels().map((node) => graph.nodes.id(node))).toEqual([
      'bucket:crown',
      'bucket:second',
    ]);
    expect(graph.nodes.subType(graph.nodes.lookup('host:server') ?? -1)).toBe('host');
    expect(stats).toMatchObject({
      entities: 9,
      crownJewels: 2,
      relationshipsRead: 6,
      relationshipsDropped: 1,
    });
  });

  it('reads no entity of a space with more entities than the cap', async () => {
    const reader = readerOf();
    const entities = jest.spyOn(reader, 'entities');
    const read = await readGraph(toWholeGraphReader(reader, newGraphReadStats()), { maxNodes: 8 });

    expect(read).toEqual({ outcome: 'cap', nodesRead: 9, edgesRead: 0 });
    expect(entities).not.toHaveBeenCalled();
  });

  it('stops reading relationships at the first page past the cap', async () => {
    const stats = newGraphReadStats();
    const read = await readGraph(toWholeGraphReader(readerOf(), stats), { maxEdgesRead: 3 });

    // Pages of 2: the second page takes the count to 4, past 3, and the third is never read.
    expect(read).toEqual({ outcome: 'cap', nodesRead: 9, edgesRead: 4 });
    expect(stats.relationshipsRead).toBe(4);
  });
});

describe('entityDocuments', () => {
  it('gives every entity one document with each result it has', async () => {
    const { graph, results } = await runJob();
    const documents = [...entityDocuments(resultsOfWholeGraph(graph, results), RUN)];
    const byId = new Map(documents.map((document) => [document.entity.id, document]));

    expect(documents).toHaveLength(9);
    expect(byId.get('user:alice')).toEqual({
      '@timestamp': RUN.timestamp,
      entity: { id: 'user:alice' },
      calculation_run_id: 'run-1',
      graph: {
        crown_jewels: [{ entity_id: 'bucket:crown', hops: 3, next_entity_id: 'group:admins' }],
        risk: expect.any(Number),
        cluster: expect.any(Number),
        peer_group: expect.any(Number),
        component: expect.any(Number),
      },
    });
    expect(byId.get('host:server')?.graph.crown_jewels).toEqual([
      { entity_id: 'bucket:crown', hops: 1, next_entity_id: 'bucket:crown' },
    ]);
    expect(byId.get('user:carol')?.graph.crown_jewels).toEqual([
      { entity_id: 'bucket:second', hops: 1, next_entity_id: 'bucket:second' },
    ]);
    // A crown jewel gets no record for itself, and dave reaches nothing.
    expect(byId.get('bucket:crown')?.graph.crown_jewels).toBeUndefined();
    expect(byId.get('user:dave')?.graph.crown_jewels).toBeUndefined();
    // No relationship of its own to compare: no peer group.
    expect(byId.get('user:dave')?.graph.peer_group).toBeUndefined();
    // Risk moves along relationships, from alice toward what she can reach, and nowhere else.
    expect(byId.get('bucket:crown')?.graph.risk).toBeGreaterThan(0);
    expect(byId.get('user:carol')?.graph.risk).toBeUndefined();
  });

  it('puts entities that share their access in one peer group, and connected entities in one component', async () => {
    const { graph, results } = await runJob();
    const byId = new Map(
      [...entityDocuments(resultsOfWholeGraph(graph, results), RUN)].map((document) => [
        document.entity.id,
        document,
      ])
    );
    const of = (id: string) => byId.get(id)?.graph;

    expect(of('user:alice')?.peer_group).toBe(of('user:bob')?.peer_group);
    expect(of('user:alice')?.component).toBe(of('bucket:crown')?.component);
    expect(of('user:carol')?.component).toBe(of('bucket:second')?.component);
    expect(of('user:carol')?.component).not.toBe(of('user:alice')?.component);
    expect(of('user:dave')?.component).not.toBe(of('user:alice')?.component);
  });
});

describe('runDocument', () => {
  it('names each crown jewel beside its own choke points', async () => {
    const { graph, results } = await runJob();
    const document = runDocument(resultsOfWholeGraph(graph, results), RUN);

    expect(document.reach).toEqual({ entities: 5, pairs: 5 });
    // Each row's reach is its own crown jewel's: four entities reach the first, one the second.
    expect(
      document.choke_points?.map(({ crown_jewel_entity_id: id, entities_reaching: n }) => [id, n])
    ).toEqual([
      ['bucket:crown', 4],
      ['bucket:second', 1],
    ]);
    // The link into the crown jewel cuts off all four entities that reach it.
    expect(document.choke_points?.[0].top_links[0]).toEqual({
      from_entity_id: 'host:server',
      kind: 'can_read',
      to_entity_id: 'bucket:crown',
      cut_off: 4,
    });
  });

  it('lists the fixes in the order they were picked, and sums up the per-entity results', async () => {
    const { graph, results } = await runJob();
    const document = runDocument(resultsOfWholeGraph(graph, results), RUN);

    expect(document.fixes.pairs).toBe(5);
    expect(document.fixes.picks).toHaveLength(2);
    // Cutting one link on the only path to the first crown jewel removes four of the five pairs.
    expect(document.fixes.picks[0]).toMatchObject({ exact: true, gain: 4, pairs_left: 1 });
    expect(document.fixes.picks[0].to_entity_id).toMatch(
      /^(group:admins|host:server|bucket:crown)$/
    );
    expect(document.fixes.picks[1]).toMatchObject({
      from_entity_id: 'user:carol',
      kind: 'can_read',
      to_entity_id: 'bucket:second',
      exact: true,
      gain: 1,
      pairs_left: 0,
    });
    // alice's group, bob's server and the crown jewel; carol and the second; dave; the plain bucket.
    expect(document.components).toBe(4);
    // alice, her group, its server and the crown jewel.
    expect(document.risk.entities).toBe(4);
    expect(document.risk.max).toBeLessThan(document.risk.sum);
  });
});

describe('the graph left in Elasticsearch', () => {
  const riskSeedOf = (id: string): number => (id === 'user:alice' ? 100 : 0);
  const isEntity = new Set(ENTITIES.map(({ entityId }) => entityId));

  // What the Entity Store's readers give: each entity with the relationships its arrays hold, in
  // the entities' order; and the relationships into a set of entities.
  const rowsReader: EntityRowsReader = {
    countEntities: async () => ENTITIES.length,
    rows: (idsOnly) =>
      pagesOf(
        ENTITIES.map(({ entityId }): EntityRelationships => {
          const held = idsOnly ? [] : RELATIONSHIPS.filter((held_) => held_.entityId === entityId);
          return {
            entityId,
            targetEntityIds: held.map(({ targetEntityId }) => targetEntityId),
            kinds: held.map(({ kind }) => kind),
          };
        }),
        4
      ),
  };
  const edgeReader: EdgeReader = {
    async *edgesInto(nodeIds) {
      const into = new Set(nodeIds);
      yield RELATIONSHIPS.filter(({ targetEntityId }) => into.has(targetEntityId)).map(
        ({ entityId, kind, targetEntityId }) => ({ fromId: entityId, kind, toId: targetEntityId })
      );
    },
  };

  const runInPasses = async (): Promise<GraphJobResults> => {
    const walk = await readReachingGraph(edgeReader, ['bucket:crown', 'bucket:second'], {
      maxEdgesRead: 1_000,
      signal: new AbortController().signal,
    });
    if (walk.outcome !== 'completed') throw new Error('the walk did not complete');
    const crownJewels = await crownJewelJob(walk.graph, undefined, { picks: 2 });
    const whole = await sharedPasses(
      toGraphScan(rowsReader),
      { riskPasses: 20, clusterPasses: 20 },
      { riskSeedOf, capacity: ENTITIES.length }
    );
    return {
      entities: whole.nodes,
      crownJewelGraph: walk.graph,
      crownJewels,
      risk: whole.risk,
      riskPasses: whole.riskPasses,
      cluster: whole.cluster,
      peerGroup: whole.peerGroup,
      component: whole.component,
    };
  };

  it('holds only what reaches a crown jewel for the walk, and every entity for the passes', async () => {
    const results = await runInPasses();

    // alice, bob, their group, its server and carol reach a crown jewel; dave and the plain bucket don't.
    expect(results.crownJewelGraph.nodeCount).toBe(7);
    expect(results.entities.size).toBe(9);
    // The relationship to an entity that isn't in the space is dropped, as in memory.
    expect(isEntity.has('group:gone')).toBe(false);
    expect(results.entities.lookup('group:gone')).toBeUndefined();
  });

  it('writes what the job writes with the graph in memory', async () => {
    const inPasses = await runInPasses();
    const { graph, results } = await runJob();
    const inMemory = resultsOfWholeGraph(graph, results);
    const passDocuments = [...entityDocuments(inPasses, RUN)];
    const memoryById = new Map(
      [...entityDocuments(inMemory, RUN)].map((document) => [document.entity.id, document])
    );

    expect(passDocuments).toHaveLength(9);
    for (const document of passDocuments) {
      const { graph: inMemoryGraph } = memoryById.get(document.entity.id) ?? {};
      expect(document.graph.crown_jewels).toEqual(inMemoryGraph?.crown_jewels);
      expect(document.graph.cluster).toBe(inMemoryGraph?.cluster);
      expect(document.graph.peer_group).toBe(inMemoryGraph?.peer_group);
      // The same sums in another order: equal to the last digits, not to the last bit.
      expect(document.graph.risk ?? 0).toBeCloseTo(inMemoryGraph?.risk ?? 0, 9);
    }
    // Components are numbered in each job's own way: the same entities share one.
    const together = (documents: typeof passDocuments, a: string, b: string): boolean => {
      const of = (id: string) => documents.find(({ entity }) => entity.id === id)?.graph.component;
      return of(a) === of(b);
    };
    expect(together(passDocuments, 'user:alice', 'bucket:crown')).toBe(true);
    expect(together(passDocuments, 'user:carol', 'bucket:second')).toBe(true);
    expect(together(passDocuments, 'user:carol', 'user:alice')).toBe(false);

    const [passRun, memoryRun] = [runDocument(inPasses, RUN), runDocument(inMemory, RUN)];
    expect(passRun.reach).toEqual(memoryRun.reach);
    expect(passRun.choke_points).toEqual(memoryRun.choke_points);
    expect(passRun.fixes).toEqual(memoryRun.fixes);
    expect(passRun.clusters).toBe(memoryRun.clusters);
    expect(passRun.peer_groups).toBe(memoryRun.peer_groups);
    expect(passRun.components).toBe(memoryRun.components);
    expect(passRun.risk.entities).toBe(memoryRun.risk.entities);
    expect(passRun.risk.passes).toBe(memoryRun.risk.passes);
  });

  it('writes the same documents in two parts as in one', async () => {
    const results = await runInPasses();
    // The first part's documents, then the second's added to them or, for an entity with none, new.
    const inTwoParts = new Map<string, Record<string, unknown>>();
    for (const document of crownJewelDocuments(results, RUN)) {
      inTwoParts.set(document.entity.id, document);
    }
    // alice, bob, their group, its server and carol: a crown jewel has no hops to itself.
    expect([...inTwoParts.keys()].sort()).toEqual([
      'group:admins',
      'host:server',
      'user:alice',
      'user:bob',
      'user:carol',
    ]);
    for (const document of wholeGraphDocuments(results, RUN)) {
      const first = inTwoParts.get(document.entity.id) as { graph: object } | undefined;
      inTwoParts.set(document.entity.id, {
        ...document,
        graph: { ...first?.graph, ...document.graph },
      });
    }

    const inOne = [...entityDocuments(results, RUN)];
    expect(inOne).toHaveLength(9);
    expect([...inTwoParts.values()]).toHaveLength(9);
    for (const document of inOne) expect(inTwoParts.get(document.entity.id)).toEqual(document);
    expect({ ...RUN_FIELDS, ...crownJewelSummary(results), ...wholeGraphSummary(results) }).toEqual(
      runDocument(results, RUN)
    );
  });
});
