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
  memoryReserveMb: 256,
  estimatedBytesPerEntity: 250,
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

const setup = ({
  mode,
  info,
  config,
}: {
  mode: GraphDailyJobMode;
  info: boolean;
  config?: Partial<GraphDailyJobConfig>;
}) => {
  const logger = loggingSystemMock.createLogger();
  logger.isLevelEnabled.mockImplementation((level) => info && level === 'info');
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.indices.exists.mockResolvedValue(false);
  esClient.deleteByQuery.mockResolvedValue({ deleted: 0 });
  /** The entity documents as Elasticsearch would hold them: an update adds to a document's fields. */
  const documents = new Map<string, EntityDocument>();
  const bulk = jest.fn(({ datasource, onDocument }) => {
    const written = (async () => {
      let successful = 0;
      for await (const document of datasource as AsyncIterable<EntityDocument>) {
        const action = onDocument(document);
        if (Array.isArray(action)) {
          const [{ update }, options] = action;
          expect(options).toEqual({ doc_as_upsert: true });
          const held = documents.get(update._id);
          documents.set(update._id, {
            ...held,
            ...document,
            graph: { ...held?.graph, ...document.graph },
          });
        } else {
          documents.set(action.index._id, document);
        }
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
  const run = createGraphDailyJobMaintainer({ ...CONFIG, ...config }, getStartServices);
  const context = {
    status: { metadata: { namespace: 'default' } },
    signal: new AbortController().signal,
    logger,
    esClient,
    crudClient: {},
    relationshipsClient,
  } as unknown as Parameters<typeof run>[0];
  /** The lines logged at info under one name, parsed. */
  const lines = (name: string) =>
    logger.info.mock.calls
      .map(([message]) => String(message).replace(PREFIX, ''))
      .filter((message) => message.startsWith(`${name}: `))
      .map((message) => JSON.parse(message.slice(name.length + 2)));
  return { run: () => run(context), lines, logger, esClient, bulk, documents };
};

interface EntityDocument {
  '@timestamp': string;
  entity: { id: string };
  calculation_run_id: string;
  graph: Record<string, unknown>;
}

/** The run document a run wrote. */
const runDocumentOf = ({ esClient }: ReturnType<typeof setup>) => {
  const [{ document }] = esClient.index.mock.calls[0] as unknown as [
    { document: Record<string, unknown> },
  ];
  return document;
};

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** Kibana in a container of 2 GB that has `available()` bytes left each time it is asked. */
const inContainer = (available: () => number) => {
  jest.spyOn(process, 'constrainedMemory').mockReturnValue(2 * GB);
  jest.spyOn(process, 'availableMemory').mockImplementation(available);
};

const names = (entries: Array<{ name: string }>) => entries.map(({ name }) => name);
const WRITE_STEPS = ['writeDetails', 'clearOlderRuns', 'writeSummaries'];
const ALL = ['A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'];

describe('the graph daily job maintainer', () => {
  afterEach(() => jest.restoreAllMocks());

  it('measures nothing and logs no record when the logger is set above info', async () => {
    const { run, lines, bulk } = setup({ mode: 'memory', info: false });

    const state = await run();

    expect(state).toMatchObject({ lastRun: { outcome: 'completed', mode: 'memory', entities: 8 } });
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(lines('record')).toEqual([]);
    expect(lines('step')).toEqual([]);
  });

  it('with the graph in memory, logs the read, each algorithm and each step of the write', async () => {
    const { run, lines } = setup({ mode: 'memory', info: true });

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
    const { run, lines } = setup({ mode: 'passes', info: true });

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
    const quiet = setup({ mode: 'passes', info: false });
    const measured = setup({ mode: 'passes', info: true });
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

  describe('in the bounded mode', () => {
    /** What a run left, with what differs from run to run taken out. */
    const leftBy = (ran: ReturnType<typeof setup>) => {
      const {
        '@timestamp': at,
        calculation_run_id: runId,
        seconds,
        memory,
        mode,
        passes,
        ...run
      } = runDocumentOf(ran);
      // A pass's own seconds differ too: what it did does not.
      const passesDone = (passes as Array<Record<string, unknown>>).map(
        ({ seconds: took, readSeconds, ...pass }) => pass
      );
      const entities = [...ran.documents.entries()]
        .map(([id, { calculation_run_id: of, '@timestamp': writtenAt, ...document }]) => [
          id,
          { ...document, ofThisRun: of === runId && writtenAt === at },
        ])
        .sort();
      return { run: { ...run, passes: passesDone }, entities };
    };

    it('leaves the same entity documents and run document as the passes mode', async () => {
      const passes = setup({ mode: 'passes', info: false });
      const bounded = setup({ mode: 'bounded', info: false });
      await passes.run();
      const state = await bounded.run();

      expect(state).toMatchObject({
        lastRun: { outcome: 'completed', mode: 'bounded', entities: 8, entitiesWritten: 8 },
      });
      expect(leftBy(bounded)).toEqual(leftBy(passes));
      expect(leftBy(bounded).entities).toHaveLength(8);
      // Every document is of this run, the ones the first part wrote too.
      expect(
        leftBy(bounded).entities.every(
          ([, document]) => (document as { ofThisRun: boolean }).ofThisRun
        )
      ).toBe(true);
      expect(Object.keys(runDocumentOf(bounded)).sort()).toEqual(
        Object.keys(runDocumentOf(passes)).sort()
      );
      expect(runDocumentOf(bounded).seconds).toMatchObject({
        write_crown_jewels: expect.any(Number),
        write: expect.any(Number),
      });
    });

    it('writes the crown jewel results before the passes, in smaller requests', async () => {
      const { run, lines, bulk, esClient } = setup({ mode: 'bounded', info: true });

      await run();

      expect(names(lines('phase'))).toEqual([
        'estimate',
        'crownJewels',
        'walk',
        'compute',
        'writeCrownJewels',
        'passes',
        'writeBack',
      ]);
      const steps = lines('step');
      expect(steps[0]).toMatchObject({
        name: 'estimateMemory',
        entities: 8,
        estimatedMB: 0,
        containerLimitMB: expect.any(Number),
        availableMB: expect.any(Number),
      });
      const stepNames = names(steps);
      expect(stepNames.indexOf('writeCrownJewels')).toBeLessThan(stepNames.indexOf('pass-0'));
      expect(steps[stepNames.indexOf('writeCrownJewels')]).toMatchObject({
        kind: 'write',
        algorithms: ['A2', 'A3', 'A7'],
        // alice, bob, their group, its server and carol: a crown jewel has no hops to itself.
        entitiesWritten: 5,
      });
      expect(stepNames.slice(-3)).toEqual(WRITE_STEPS);
      expect(names(lines('record')[0].writeSteps)).toEqual(['writeCrownJewels', ...WRITE_STEPS]);

      // The crown jewels' part, then every entity's: two requests at a time of 1 MB each.
      expect(bulk).toHaveBeenCalledTimes(2);
      for (const [options] of bulk.mock.calls) {
        expect(options).toMatchObject({ concurrency: 2, flushBytes: 1_000_000 });
      }
      // What only the first part wrote is cleared with what an older run left.
      expect(esClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              should: [
                { bool: { must_not: [{ term: { calculation_run_id: expect.any(String) } }] } },
                { bool: { must_not: [{ exists: { field: 'graph.component' } }] } },
              ],
              minimum_should_match: 1,
            },
          },
        }),
        expect.anything()
      );
    });

    it('reads and writes nothing when the estimate does not fit in what the container has left', async () => {
      // 300 MB left and 256 MB to keep free: the 8 entities' 2,000 bytes fit, 8 at 10 MB each don't.
      inContainer(() => 300 * MB);
      const fits = setup({ mode: 'bounded', info: false });
      expect(await fits.run()).toMatchObject({ lastRun: { outcome: 'completed' } });

      const logger = loggingSystemMock.createLogger();
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      const withReader = jest.spyOn(relationshipsClient, 'withReader');
      const run = createGraphDailyJobMaintainer(
        { ...CONFIG, estimatedBytesPerEntity: 10 * MB },
        (async () => [
          { uiSettings: { asScopedToClient: () => ({ get: async () => 'bounded' }) } },
        ]) as unknown as StartServicesAccessor
      );
      const state = await run({
        status: { metadata: { namespace: 'default' } },
        signal: new AbortController().signal,
        logger,
        esClient,
        crudClient: {},
        relationshipsClient,
      } as unknown as Parameters<typeof run>[0]);

      expect(state).toMatchObject({
        lastRun: {
          outcome: 'memory_limit',
          entities: 8,
          estimatedMB: 80,
          availableMB: 300,
          containerLimitMB: 2048,
        },
      });
      expect(withReader).not.toHaveBeenCalled();
      expect(esClient.index).not.toHaveBeenCalled();
    });

    it('ends the run itself, without failing, once the container is nearly full', async () => {
      // Room at the estimate, then less than the 256 MB to keep free once the walk begins.
      let left = GB;
      inContainer(() => left);
      const { withReader } = relationshipsClient;
      jest.spyOn(relationshipsClient, 'withReader').mockImplementation((options, read) => {
        left = 100 * MB;
        return withReader(options, read);
      });
      const { run, lines, bulk, esClient, logger } = setup({ mode: 'bounded', info: true });

      const state = await run();

      expect(state).toMatchObject({
        lastRun: {
          outcome: 'memory_limit',
          mode: 'bounded',
          where: 'hop 1 of the walk',
          availableMB: 100,
          containerLimitMB: 2048,
        },
      });
      expect(bulk).not.toHaveBeenCalled();
      expect(esClient.index).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('stopped itself'));
      expect(lines('record')[0]).toMatchObject({ outcome: 'memory_limit' });
    });

    it('leaves the other modes to run whatever the container has left', async () => {
      inContainer(() => 0);
      const { run } = setup({ mode: 'passes', info: false });

      expect(await run()).toMatchObject({ lastRun: { outcome: 'completed' } });
    });

    it('with no memory to keep free, records what the container has left and runs on', async () => {
      // Nothing left at all, and an estimate far past it: neither stops the run.
      inContainer(() => 0);
      const { run, lines } = setup({
        mode: 'bounded',
        info: true,
        config: { memoryReserveMb: 0, estimatedBytesPerEntity: 10 * MB },
      });

      expect(await run()).toMatchObject({ lastRun: { outcome: 'completed', entitiesWritten: 8 } });
      expect(lines('step')[0]).toMatchObject({
        name: 'estimateMemory',
        estimatedMB: 80,
        containerLimitMB: 2048,
        availableMB: 0,
      });
      expect(lines('record')[0].memory).toMatchObject({
        containerLimitMB: 2048,
        leastAvailableMB: 0,
        container: { source: 'node', usageMB: 2048 },
      });
    });
  });

  it('logs the record of a run that fails, with the steps it had ended', async () => {
    const { run, lines, esClient } = setup({ mode: 'memory', info: true });
    esClient.deleteByQuery.mockRejectedValue(new Error('no shard'));

    await expect(run()).rejects.toThrow('no shard');

    const [record] = lines('record');
    expect(record).toMatchObject({ outcome: 'failed', error: 'no shard' });
    expect(names(record.phases)).toEqual(['read', 'compute', 'unfinished']);
    expect(record.phases[2].steps).toEqual(['writeDetails']);
  });
});
