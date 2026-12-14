/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServicesAccessor } from '@kbn/core/server';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type {
  EntityRelationships,
  EntityRowsReaderOptions,
  GraphEntity,
  GraphReaderOptions,
  Relationship,
  RelationshipsReaderOptions,
} from '@kbn/entity-store/server';
import type { GraphDailyJobMode } from '../../../../../common/entity_analytics/graph_daily_job/constants';
import {
  createGraphDailyJobMaintainer,
  type GraphDailyJobConfig,
} from './graph_daily_job_maintainer';

// The walk's reader is handed to the walk as it is, and the space's settings aren't read.
jest.mock('../../blast_radius/maintainer/blast_radius_maintainer', () => ({
  readRelationshipsFormat: jest.fn(async () => 'arrays'),
  toEdgeReader: (reader: unknown) => reader,
}));
jest.mock('../../blast_radius/crown_jewels', () => ({
  ...jest.requireActual('../../blast_radius/crown_jewels'),
  listCrownJewels: jest.fn(async () => ['bucket:crown', 'bucket:second']),
}));
jest.mock('../../utils/internal_saved_objects_client', () => ({
  buildNamespacedInternalSavedObjectsClientUnsafe: jest.fn(() => ({})),
}));

// The small company of the job's own tests: one path to the first crown jewel, through the admins
// group and its server, and carol straight to the second.
const ENTITIES: GraphEntity[] = [
  { entityId: 'user:alice', subType: 'okta_user' },
  { entityId: 'user:bob', subType: 'okta_user' },
  { entityId: 'user:carol', subType: 'okta_user' },
  { entityId: 'user:dave', subType: 'okta_user' },
  { entityId: 'group:admins', subType: 'ad_group' },
  { entityId: 'host:server', subType: 'host' },
  { entityId: 'bucket:crown', subType: 'bucket', criticality: 'extreme_impact' },
  { entityId: 'bucket:second', subType: 'bucket', criticality: 'extreme_impact' },
];

const RELATIONSHIPS: Relationship[] = [
  { entityId: 'user:alice', kind: 'member_of', targetEntityId: 'group:admins' },
  { entityId: 'user:bob', kind: 'member_of', targetEntityId: 'group:admins' },
  { entityId: 'group:admins', kind: 'local_admin', targetEntityId: 'host:server' },
  { entityId: 'host:server', kind: 'can_read', targetEntityId: 'bucket:crown' },
  { entityId: 'user:carol', kind: 'can_read', targetEntityId: 'bucket:second' },
];

const CONFIG = {
  requestsInFlight: 2,
  maxEntities: 100,
  maxRelationshipsRead: 1_000,
  fixes: 2,
  passes: 20,
  riskTolerance: 0.001,
} as GraphDailyJobConfig;

type Search = NonNullable<GraphReaderOptions['onSearch']>;

/** Pages of the items, each reported as one search that Elasticsearch took 3 of its 4 ms on. */
const pagesOf = async function* <T>(
  items: readonly T[],
  pageSize: number,
  read: Parameters<Search>[0]['read'],
  onSearch?: Search
) {
  for (let at = 0; at < items.length; at += pageSize) {
    const page = items.slice(at, at + pageSize);
    onSearch?.({ read, tookMs: 3, roundTripMs: 4, documents: page.length });
    yield page;
  }
};

/** The Entity Store's three readers over the small company. */
const relationshipsClient = {
  graphReader: async ({ onSearch }: GraphReaderOptions) => ({
    countEntities: async () => ENTITIES.length,
    entities: () => pagesOf(ENTITIES, 4, 'entities', onSearch),
    relationships: () => pagesOf(RELATIONSHIPS, 2, 'relationships', onSearch),
  }),
  withReader: async <T>(
    { onSearch }: RelationshipsReaderOptions,
    read: (reader: unknown) => Promise<T>
  ): Promise<T> =>
    read({
      async *edgesInto(nodeIds: readonly string[]) {
        const into = new Set(nodeIds);
        const found = RELATIONSHIPS.filter(({ targetEntityId }) => into.has(targetEntityId));
        onSearch?.({ tookMs: 3, roundTripMs: 4, relationships: found.length });
        yield found.map(({ entityId, kind, targetEntityId }) => ({
          fromId: entityId,
          kind,
          toId: targetEntityId,
        }));
      },
    }),
  withEntityRowsReader: async <T>(
    { onSearch }: EntityRowsReaderOptions,
    read: (reader: unknown) => Promise<T>
  ): Promise<T> =>
    read({
      countEntities: async () => ENTITIES.length,
      rows: (idsOnly: boolean) =>
        pagesOf(
          ENTITIES.map(({ entityId }): EntityRelationships => {
            const held = idsOnly ? [] : RELATIONSHIPS.filter((r) => r.entityId === entityId);
            return {
              entityId,
              targetEntityIds: held.map(({ targetEntityId }) => targetEntityId),
              kinds: held.map(({ kind }) => kind),
            };
          }),
          4,
          'rows',
          onSearch
        ),
    }),
};

const PREFIX = /^Graph daily job run [0-9a-f-]+ /;

const setup = ({ mode, debug }: { mode: GraphDailyJobMode; debug: boolean }) => {
  const logger = loggingSystemMock.createLogger();
  logger.isLevelEnabled.mockImplementation((level) => debug && level === 'debug');
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.indices.exists.mockResolvedValue(false);
  esClient.deleteByQuery.mockResolvedValue({ deleted: 0 });
  const bulk = jest.fn(({ datasource, onDocument }) => {
    const written = (async () => {
      let successful = 0;
      for await (const document of datasource) {
        onDocument(document);
        successful++;
      }
      return { successful, failed: 0 };
    })();
    return Object.assign(written, { abort: jest.fn() });
  });
  esClient.helpers.bulk = bulk as unknown as typeof esClient.helpers.bulk;
  const getStartServices = (async () => [
    { uiSettings: { asScopedToClient: () => ({ get: async () => mode }) } },
  ]) as unknown as StartServicesAccessor;
  const run = createGraphDailyJobMaintainer(CONFIG, getStartServices);
  const context = {
    status: { metadata: { namespace: 'default' } },
    signal: new AbortController().signal,
    logger,
    esClient,
    crudClient: {},
    relationshipsClient,
  } as unknown as Parameters<typeof run>[0];
  /** The lines logged at debug under one name, parsed. */
  const lines = (name: string) =>
    logger.debug.mock.calls
      .map(([message]) => String(message).replace(PREFIX, ''))
      .filter((message) => message.startsWith(`${name}: `))
      .map((message) => JSON.parse(message.slice(name.length + 2)));
  return { run: () => run(context), lines, logger, esClient, bulk };
};

const names = (entries: Array<{ name: string }>) => entries.map(({ name }) => name);
const WRITE_STEPS = ['writeDetails', 'clearOlderRuns', 'writeSummaries'];
const ALL = ['A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'];

describe('the graph daily job maintainer', () => {
  it('measures nothing and logs no record unless the logger is at debug', async () => {
    const { run, lines, bulk } = setup({ mode: 'memory', debug: false });

    const state = await run();

    expect(state).toMatchObject({ lastRun: { outcome: 'completed', mode: 'memory', entities: 8 } });
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(lines('record')).toEqual([]);
    expect(lines('step')).toEqual([]);
  });

  it('with the graph in memory, logs the read, each algorithm and each step of the write', async () => {
    const { run, lines } = setup({ mode: 'memory', debug: true });

    const state = await run();

    expect(state).toMatchObject({ lastRun: { outcome: 'completed', entitiesWritten: 8 } });
    expect(names(lines('phase'))).toEqual(['read', 'compute', 'writeBack']);
    const steps = lines('step');
    expect(names(steps)).toEqual([
      'readEntities',
      'readRelationships',
      'buildGraph',
      'crown-jewel-walks',
      'fixes',
      'risk-propagation',
      'clusters',
      'peer-groups',
      'components',
      ...WRITE_STEPS,
    ]);
    // Each scan's searches, with Elasticsearch's share of them: 3 of every 4 ms.
    expect(steps[0]).toMatchObject({ kind: 'read', algorithms: ALL, requests: 2, entities: 8 });
    expect(steps[1]).toMatchObject({
      kind: 'read',
      requests: 3,
      elasticsearchShare: 0.75,
      relationshipsRead: 5,
    });
    expect(steps.slice(3, 9).map(({ algorithms }) => algorithms)).toEqual([
      ['A2'],
      ['A3', 'A7'],
      ['A4'],
      ['A5'],
      ['A6'],
      ['A8'],
    ]);

    const [record] = lines('record');
    expect(record).toMatchObject({
      mode: 'memory',
      namespace: 'default',
      outcome: 'completed',
      relationships: 5,
      entities: 8,
      crownJewels: 2,
      settings: { requestsInFlight: 2 },
      phases: [
        { name: 'read', steps: ['readEntities', 'readRelationships', 'buildGraph'], requests: 5 },
        { name: 'compute' },
        { name: 'writeBack', steps: WRITE_STEPS },
      ],
      searches: { requests: 5, elasticsearchShare: 0.75 },
      memory: { heapLimitMB: expect.any(Number), processMaxRssMB: expect.any(Number) },
    });
    expect(names(record.writeSteps)).toEqual(WRITE_STEPS);
    // Every algorithm but the choke points has a step of its own; they are timed inside the fixes.
    expect(record.algorithms.all).toMatchObject({ steps: 6 });
    expect(record.algorithms.A2).toMatchObject({ ownSteps: 1, sharedSteps: 0 });
    expect(record.algorithms.A3).toMatchObject({
      ownSteps: 0,
      sharedSteps: 1,
      sharedWith: ['A7'],
      reportedSeconds: expect.any(Number),
    });
    for (const algorithm of ['A4', 'A5', 'A6', 'A8']) {
      expect(record.algorithms[algorithm]).toMatchObject({ ownSteps: 1, sharedSteps: 0 });
    }
  });

  it('with the graph left in Elasticsearch, logs each hop of the walk and each pass', async () => {
    const { run, lines } = setup({ mode: 'passes', debug: true });

    const state = await run();

    expect(state).toMatchObject({ lastRun: { outcome: 'completed', mode: 'passes', walkHops: 3 } });
    expect(names(lines('phase'))).toEqual([
      'crownJewels',
      'walk',
      'compute',
      'passes',
      'writeBack',
    ]);
    // A hop per round of reads: the crown jewels, the server and carol, the group, then alice and bob.
    const hops = lines('hop');
    expect(hops.map(({ hop }) => hop)).toEqual([1, 2, 3, 4]);
    expect(hops[0]).toMatchObject({
      frontierSize: 2,
      relationshipsRead: 2,
      requests: 1,
      searchTookSeconds: 0.003,
      searchRoundTripSeconds: 0.004,
      elasticsearchShare: 0.75,
    });

    const steps = lines('step');
    const stepNames = names(steps);
    expect(stepNames.slice(0, 7)).toEqual([
      'crownJewels',
      'walk',
      'crown-jewel-walks',
      'fixes',
      'countEntities',
      'pass-0',
      'pass-1',
    ]);
    expect(stepNames).toContain('peer-grouping');
    expect(stepNames.slice(-3)).toEqual(WRITE_STEPS);
    const step = (name: string) => steps[stepNames.indexOf(name)];
    expect(step('walk')).toMatchObject({
      kind: 'read',
      algorithms: ['A2', 'A3', 'A7'],
      requests: 4,
    });
    // The ids are read once for the four algorithms that read every entity.
    expect(step('pass-0')).toMatchObject({
      kind: 'processing',
      algorithms: ['A4', 'A5', 'A6', 'A8'],
      jobs: ['ids'],
      requests: 2,
    });
    // The first pass over the relationships serves all four, and its wait for the read is told apart.
    expect(step('pass-1')).toMatchObject({
      algorithms: ['A4', 'A5', 'A6', 'A8'],
      jobs: ['risk', 'clusters', 'peers', 'components'],
      links: 5,
      readSeconds: expect.any(Number),
    });
    expect(step('peer-grouping')).toMatchObject({ algorithms: ['A6'], jobs: ['peers'] });

    const [record] = lines('record');
    // The passes stop once the risk and the clusters settle, which is soon on a graph this small.
    expect(record).toMatchObject({
      mode: 'passes',
      outcome: 'completed',
      relationshipReads: expect.any(Number),
    });
    expect(names(record.writeSteps)).toEqual(WRITE_STEPS);
    expect(record.algorithms.all).toMatchObject({ steps: 3 });
    // The walks back share the list of crown jewels and the walk with the choke points and the fixes.
    expect(record.algorithms.A2).toMatchObject({
      ownSteps: 1,
      sharedSteps: 2,
      sharedWith: ['A3', 'A7'],
    });
    // Components have no step of their own: the passes they join are shared.
    expect(record.algorithms.A8).toMatchObject({ ownSteps: 0, sharedWith: ['A4', 'A5', 'A6'] });
    expect(record.algorithms.A6.ownSteps).toBe(1);
  });

  it('writes the same run document whether or not it measures', async () => {
    const quiet = setup({ mode: 'passes', debug: false });
    const measured = setup({ mode: 'passes', debug: true });
    await quiet.run();
    await measured.run();

    const documentOf = ({ esClient }: typeof quiet) => {
      const [{ document }] = esClient.index.mock.calls[0] as unknown as [
        { document: Record<string, unknown> },
      ];
      return document;
    };
    const stable = ({
      counts,
      kinds,
      risk,
      clusters,
      peer_groups: peers,
      components,
    }: Record<string, unknown>) => ({
      counts,
      kinds,
      risk,
      clusters,
      peers,
      components,
    });
    expect(stable(documentOf(measured))).toEqual(stable(documentOf(quiet)));
    expect(Object.keys(documentOf(measured)).sort()).toEqual(Object.keys(documentOf(quiet)).sort());
  });

  it('logs the record of a run that fails, with the steps it had ended', async () => {
    const { run, lines, esClient } = setup({ mode: 'memory', debug: true });
    esClient.deleteByQuery.mockRejectedValue(new Error('no shard'));

    await expect(run()).rejects.toThrow('no shard');

    const [record] = lines('record');
    expect(record).toMatchObject({ outcome: 'failed', error: 'no shard' });
    expect(names(record.phases)).toEqual(['read', 'compute', 'unfinished']);
    expect(record.phases[2].steps).toEqual(['writeDetails']);
  });
});
