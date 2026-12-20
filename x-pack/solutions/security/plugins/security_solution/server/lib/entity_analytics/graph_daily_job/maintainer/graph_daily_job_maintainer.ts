/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { StartServicesAccessor } from '@kbn/core/server';
import type { RegisterEntityMaintainerConfig } from '@kbn/entity-store/server';
import {
  LinksPastCap,
  crownJewelJob,
  dailyJob,
  eventLoopBudget,
  readGraph,
  readReachingGraph,
  sharedPasses,
} from '@kbn/graph-algorithms';
import type {
  CrownJewelResults,
  DailyStep,
  EventLoopBudget,
  SharedPassesResult,
  SharedPassesStep,
  WholeGraph,
} from '@kbn/graph-algorithms';
import {
  GRAPH_DAILY_JOB_MODE_SETTING,
  type GraphDailyJobMode,
} from '../../../../../common/entity_analytics/graph_daily_job/constants';
import type { ConfigType } from '../../../../config';
import { buildNamespacedInternalSavedObjectsClientUnsafe } from '../../utils/internal_saved_objects_client';
import {
  readRelationshipsFormat,
  toEdgeReader,
} from '../../blast_radius/maintainer/blast_radius_maintainer';
import { listCrownJewels } from '../../blast_radius/crown_jewels';
import { WALKED_KINDS } from '../../blast_radius/walked_kinds';
import {
  GraphJobMemoryError,
  memoryGuard,
  readContainerMemory,
  type MemoryGuard,
} from '../memory_guard';
import { newGraphReadStats, toGraphScan, toWholeGraphReader } from '../read_whole_graph';
import { startRunRecord, type Algorithm, type RunRecord } from '../run_record';
import {
  crownJewelSummary,
  resultsOfWholeGraph,
  runDocument,
  wholeGraphSummary,
  writeCrownJewelResults,
  writeDailyResults,
  writeRunDocument,
  writeWholeGraphResults,
  type GraphJobResults,
  type WriteContext,
} from '../write_daily_results';

export type GraphDailyJobConfig = ConfigType['entityAnalytics']['graphDailyJob'];
type MaintainerRun = RegisterEntityMaintainerConfig['run'];
type MaintainerContext = Parameters<MaintainerRun>[0];
type MaintainerState = Awaited<ReturnType<MaintainerRun>>;
type Counts = Readonly<Record<string, number>>;
type RunResult = { readonly outcome: string } & Readonly<Record<string, number | string>>;
type Run = Readonly<{ runId: string; timestamp: string }>;

/** How a run ended: what the task keeps of it, and the seconds an algorithm timed for itself. */
interface Ended {
  readonly lastRun: RunResult;
  readonly reportedSeconds?: Partial<Record<Algorithm, number>>;
}

/** What a run computed, before anything is written; or why it computed nothing. */
type Computed =
  | {
      readonly outcome: 'completed';
      readonly results: GraphJobResults;
      readonly counts: Counts;
      /** Seconds by step, under the run document's names. */
      readonly seconds: Counts;
      /** The passes over the graph, when the job read it pass by pass. */
      readonly passes?: readonly SharedPassesStep[];
    }
  | { readonly outcome: 'cap' | 'no_crown_jewels'; readonly counts: Counts };

interface JobContext {
  readonly config: GraphDailyJobConfig;
  readonly maintainer: MaintainerContext;
  readonly relationshipsFormat: Awaited<ReturnType<typeof readRelationshipsFormat>>;
  readonly runId: string;
  /** Called at each step's end, where the job holds the most. */
  readonly sampleMemory: () => void;
  /** The run's measurements, unless the logger is set above info. */
  readonly record?: RunRecord;
  /**
   * Stops the run, with a `GraphJobMemoryError`, once Kibana's container is nearly full. Only the
   * bounded mode has one, only when it is configured to keep some of the container free, and
   * only inside a container with a memory limit.
   */
  readonly guard?: MemoryGuard;
}

/** What the walk back from the crown jewels read and A2, A3 and A7 found on it; or why not. */
type CrownJewelPart =
  | {
      readonly outcome: 'completed';
      readonly graph: WholeGraph;
      readonly crownJewels: CrownJewelResults;
      readonly counts: Counts;
    }
  | { readonly outcome: 'cap' | 'no_crown_jewels'; readonly counts: Counts };

/** What the passes over every entity found; or the counts of a space past a cap. */
type WholeGraphPart =
  | { readonly outcome: 'completed'; readonly whole: SharedPassesResult; readonly counts: Counts }
  | { readonly outcome: 'cap'; readonly counts: Counts };

/** The run document's names for the job's steps. */
const STEP_FIELDS: Readonly<Record<DailyStep, string>> = {
  'crown-jewel-walks': 'crown_jewel_walks',
  fixes: 'fixes',
  'risk-propagation': 'risk_propagation',
  clusters: 'clusters',
  'peer-groups': 'peer_groups',
  components: 'components',
};

/** The algorithms each step serves. The fixes' first round counts the choke points too. */
const STEP_ALGORITHMS: Readonly<Record<DailyStep, readonly Algorithm[]>> = {
  'crown-jewel-walks': ['A2'],
  fixes: ['A3', 'A7'],
  'risk-propagation': ['A4'],
  clusters: ['A5'],
  'peer-groups': ['A6'],
  components: ['A8'],
};

/** The algorithms that read only what reaches a crown jewel, and the ones that read every entity. */
const CROWN_JEWEL_ALGORITHMS: readonly Algorithm[] = ['A2', 'A3', 'A7'];
const WHOLE_GRAPH_ALGORITHMS: readonly Algorithm[] = ['A4', 'A5', 'A6', 'A8'];

/** The algorithms each job of a pass over the graph serves. The ids are read once for all of them. */
const PASS_JOB_ALGORITHMS: Readonly<
  Record<SharedPassesStep['jobs'][number], readonly Algorithm[]>
> = {
  ids: WHOLE_GRAPH_ALGORITHMS,
  risk: ['A4'],
  clusters: ['A5'],
  peers: ['A6'],
  components: ['A8'],
};

/** A bulk request of the bounded mode's writes: a fifth of the client's own, two at a time. */
const BOUNDED_FLUSH_BYTES = 1_000_000;
const BOUNDED_WRITES_IN_FLIGHT = 2;

const MB = 1024 * 1024;
const megabytes = (bytes: number): number => Math.round(bytes / MB);
const round = (seconds: number): number => Math.round(seconds * 1000) / 1000;
const secondsSince = (from: number): number => (performance.now() - from) / 1000;

/** The space's choice of mode, read at the start of each run: no restart is needed to change it. */
export const readGraphDailyJobMode = async (
  getStartServices: StartServicesAccessor,
  namespace: string
): Promise<GraphDailyJobMode> => {
  const [coreStart] = await getStartServices();
  const uiSettings = coreStart.uiSettings.asScopedToClient(
    buildNamespacedInternalSavedObjectsClientUnsafe({ coreStart, namespace })
  );
  return uiSettings.get<GraphDailyJobMode>(GRAPH_DAILY_JOB_MODE_SETTING);
};

/** The whole graph read into memory once, and A2 to A8 run on it there. */
const computeInMemory = async ({
  config,
  maintainer: { signal, logger, relationshipsClient },
  relationshipsFormat,
  runId,
  sampleMemory,
  record,
}: JobContext): Promise<Computed> => {
  const { requestsInFlight, maxEntities, maxRelationshipsRead, fixes, passes, riskTolerance } =
    config;
  const startedAt = performance.now();
  const stats = newGraphReadStats();
  const reader = await relationshipsClient.graphReader({
    format: relationshipsFormat,
    kinds: WALKED_KINDS,
    requestsInFlight,
    signal,
    onSearch: record?.search,
  });
  const whole = toWholeGraphReader(reader, stats);
  const read = await readGraph(
    {
      readNodes: async (limits) => {
        const nodes = await whole.readNodes(limits);
        record?.endStep('readEntities', { kind: 'read', counts: { entities: stats.entities } });
        return nodes;
      },
      readEdges: async (nodes, limits) => {
        const edges = await whole.readEdges(nodes, limits);
        record?.endStep('readRelationships', {
          kind: 'read',
          counts: { relationshipsRead: stats.relationshipsRead },
        });
        return edges;
      },
    },
    { maxNodes: maxEntities, maxEdgesRead: maxRelationshipsRead }
  );
  sampleMemory();
  // What the read took beyond its two scans: building the neighbor arrays.
  record?.endStep('buildGraph', { kind: 'processing' });
  record?.endPhase('read');
  const readSeconds = secondsSince(startedAt);
  const readCounts = { entities: stats.entities, relationshipsRead: stats.relationshipsRead };
  if (read.outcome === 'cap') return { outcome: 'cap', counts: readCounts };
  const { graph } = read;
  if (stats.crownJewels === 0) return { outcome: 'no_crown_jewels', counts: readCounts };

  const seconds: Record<string, number> = {
    read_entities: round(stats.readEntitiesSeconds),
    read_relationships: round(stats.readRelationshipsSeconds),
    // What the read took beyond its two scans: building the neighbor arrays.
    build_graph: round(readSeconds - stats.readEntitiesSeconds - stats.readRelationshipsSeconds),
  };
  // Crown jewels left out: the job takes the ones the read marked by criticality.
  const job = await dailyJob(graph, undefined, {
    budget: eventLoopBudget(signal),
    picks: fixes,
    riskPasses: passes,
    riskTolerance,
    clusterPasses: passes,
    onStep: (step, stepSeconds) => {
      seconds[STEP_FIELDS[step]] = round(stepSeconds);
      sampleMemory();
      logger.debug(`Graph daily job run ${runId} ${step}: ${stepSeconds.toFixed(1)} s`);
      record?.endStep(step, { kind: 'processing', algorithms: STEP_ALGORITHMS[step] });
    },
    // Between walks, passes and rounds, where a step holds the most.
    tick: record?.sample,
  });
  record?.endPhase('compute');
  // The graph was read within the same caps, so the job can't pass them.
  if (job.outcome === 'cap') return { outcome: 'cap', counts: readCounts };
  return {
    outcome: 'completed',
    results: resultsOfWholeGraph(graph, job),
    counts: {
      ...readCounts,
      relationships: graph.edgeCount,
      relationshipsDropped: stats.relationshipsDropped,
      crownJewels: stats.crownJewels,
    },
    seconds,
  };
};

/** The budget, with a look at the container's memory each time the event loop is given a turn. */
const guarded = (
  budget: EventLoopBudget,
  guard: MemoryGuard | undefined,
  where: string
): EventLoopBudget =>
  guard
    ? {
        spent: budget.spent,
        yield: async () => {
          await budget.yield();
          guard.check(where);
        },
      }
    : budget;

/**
 * A2, A3 and A7 with the graph left in Elasticsearch: they run on what a walk back from the crown
 * jewels reads hop by hop, from the edges index or the arrays as the space's setting says.
 */
const crownJewelPart = async (
  {
    config,
    maintainer: { signal, logger, crudClient, relationshipsClient },
    relationshipsFormat,
    runId,
    sampleMemory,
    record,
    guard,
  }: JobContext,
  seconds: Record<string, number>
): Promise<CrownJewelPart> => {
  const { requestsInFlight, maxRelationshipsRead, fixes } = config;

  const crownJewelIds = await listCrownJewels(crudClient);
  record?.endStep('crownJewels', {
    kind: 'read',
    algorithms: CROWN_JEWEL_ALGORITHMS,
    counts: { crownJewels: crownJewelIds.length },
  });
  record?.endPhase('crownJewels');
  if (crownJewelIds.length === 0) return { outcome: 'no_crown_jewels', counts: {} };

  const at = performance.now();
  const walk = await relationshipsClient.withReader(
    {
      format: relationshipsFormat,
      kinds: WALKED_KINDS,
      requestsInFlight,
      signal,
      onSearch: record?.search,
    },
    (reader) =>
      readReachingGraph(toEdgeReader(reader), crownJewelIds, {
        maxEdgesRead: maxRelationshipsRead,
        signal,
        onHop: (hop) => {
          record?.hop(hop);
          guard?.check(`hop ${hop.hop} of the walk`);
        },
      })
  );
  seconds.walk = round(secondsSince(at));
  sampleMemory();
  const counts = {
    crownJewels: crownJewelIds.length,
    walkHops: walk.hops,
    walkRelationshipsRead: walk.edgesRead,
  };
  record?.endStep('walk', { kind: 'read', algorithms: CROWN_JEWEL_ALGORITHMS, counts });
  record?.endPhase('walk');
  if (walk.outcome === 'cap') return { outcome: 'cap', counts };

  const crownJewels = await crownJewelJob(walk.graph, undefined, {
    budget: guarded(eventLoopBudget(signal), guard, 'the crown jewel walks and the fixes'),
    picks: fixes,
    onStep: (step, stepSeconds) => {
      seconds[STEP_FIELDS[step]] = round(stepSeconds);
      sampleMemory();
      logger.debug(`Graph daily job run ${runId} ${step}: ${stepSeconds.toFixed(1)} s`);
      record?.endStep(step, { kind: 'processing', algorithms: STEP_ALGORITHMS[step] });
    },
    // Between walks and rounds, where a step holds the most.
    tick: record?.sample,
  });
  record?.endPhase('compute');
  return { outcome: 'completed', graph: walk.graph, crownJewels, counts };
};

/**
 * A4, A5, A6 and A8 with the graph left in Elasticsearch: they read every entity's relationship
 * arrays again on each pass. They need each entity's relationships together and the entities in
 * the same order every time, which the arrays give and the edges index doesn't.
 */
const wholeGraphPart = async (
  {
    config,
    maintainer: { signal, logger, relationshipsClient },
    runId,
    sampleMemory,
    record,
    guard,
  }: JobContext,
  seconds: Record<string, number>
): Promise<WholeGraphPart> => {
  const { requestsInFlight, maxEntities, maxRelationshipsRead, passes, riskTolerance } = config;
  const at = performance.now();
  let entities = 0;
  let whole;
  try {
    whole = await relationshipsClient.withEntityRowsReader(
      { kinds: WALKED_KINDS, requestsInFlight, signal, onSearch: record?.search },
      async (rows) => {
        // Counted first: the tables are sized once, and a space past the cap isn't read at all.
        entities = await rows.countEntities();
        record?.endStep('countEntities', {
          kind: 'read',
          algorithms: WHOLE_GRAPH_ALGORITHMS,
          counts: { entities },
        });
        if (entities > maxEntities) return undefined;
        return sharedPasses(
          toGraphScan(rows, guard && (() => guard.check('a pass over the graph'))),
          { riskPasses: passes, riskTolerance, clusterPasses: passes },
          {
            capacity: entities,
            maxLinks: maxRelationshipsRead,
            budget: guarded(eventLoopBudget(signal), guard, 'a pass over the graph'),
            onStep: ({ step, seconds: stepSeconds, readSeconds, links = 0, ...pass }) => {
              sampleMemory();
              logger.debug(
                `Graph daily job run ${runId} ${step}: ${stepSeconds.toFixed(1)} s, ${links} relationships`
              );
              // A pass waits for its read and works on the rows in turn: the wait is told apart.
              record?.endStep(step, {
                kind: 'processing',
                algorithms: [...new Set(pass.jobs.flatMap((job) => PASS_JOB_ALGORITHMS[job]))],
                readSeconds,
                counts: { ...pass, links },
              });
            },
          }
        );
      }
    );
  } catch (error) {
    if (!(error instanceof LinksPastCap)) throw error;
    return { outcome: 'cap', counts: { entities, relationshipsRead: error.linksRead } };
  }
  record?.endPhase('passes');
  if (!whole) return { outcome: 'cap', counts: { entities } };
  seconds.passes = round(secondsSince(at));
  return {
    outcome: 'completed',
    whole,
    counts: {
      entities: whole.nodes.size,
      relationships: whole.links,
      relationshipsDropped: whole.linksDropped,
      relationshipReads: whole.linkPasses,
    },
  };
};

/** The graph left in Elasticsearch: the crown jewels' part, then the passes, all kept to the write. */
const computeInPasses = async (context: JobContext): Promise<Computed> => {
  const seconds: Record<string, number> = {};
  const reaching = await crownJewelPart(context, seconds);
  if (reaching.outcome !== 'completed') return reaching;
  const passes = await wholeGraphPart(context, seconds);
  const counts = { ...reaching.counts, ...passes.counts };
  if (passes.outcome !== 'completed') return { outcome: 'cap', counts };
  const { whole } = passes;
  return {
    outcome: 'completed',
    results: {
      entities: whole.nodes,
      crownJewelGraph: reaching.graph,
      crownJewels: reaching.crownJewels,
      risk: whole.risk,
      riskPasses: whole.riskPasses,
      cluster: whole.cluster,
      peerGroup: whole.peerGroup,
      component: whole.component,
    },
    counts,
    seconds,
    passes: whole.steps,
  };
};

/** What a run needs beyond its job to write and to end: the modes share it. */
interface RunContext extends JobContext {
  readonly mode: GraphDailyJobMode;
  readonly run: Run;
  readonly write: WriteContext;
  readonly startedAt: number;
  readonly rssPeakBytes: () => number;
}

/** The choke points are counted inside the fixes' first round: their own time, per crown jewel. */
const chokePointsSeconds = ({
  chokePoints,
}: CrownJewelResults): Partial<Record<Algorithm, number>> | undefined =>
  chokePoints && { A3: chokePoints.reduce((ms, row) => ms + row.ms, 0) / 1000 };

/** The passes and memory modes: the job computes everything, then every result is written once. */
const runThenWrite = async (context: RunContext): Promise<Ended> => {
  const { config, mode, run, write, record, relationshipsFormat, sampleMemory } = context;
  const computed = await (mode === 'memory' ? computeInMemory(context) : computeInPasses(context));
  if (computed.outcome !== 'completed') {
    return { lastRun: { outcome: computed.outcome, ...computed.counts } };
  }
  const { results, counts, seconds, passes } = computed;
  const computedAt = performance.now();

  const written = await writeDailyResults(
    write,
    results,
    run,
    record && ((step) => record.endStep(step, { kind: 'write' }))
  );
  sampleMemory();
  const writeSeconds = secondsSince(computedAt);

  await writeRunDocument(write, {
    ...runDocument(results, run),
    outcome: 'completed',
    mode,
    relationships_format: relationshipsFormat,
    counts,
    kinds: results.crownJewelGraph.kinds,
    seconds: {
      ...seconds,
      write: round(writeSeconds),
      total: round(secondsSince(context.startedAt)),
    },
    ...(passes && { passes }),
    memory: { rss_peak_bytes: context.rssPeakBytes() },
    settings: config,
  });
  record?.endStep('writeSummaries', { kind: 'write' });
  record?.endPhase('writeBack');
  return {
    lastRun: {
      outcome: 'completed',
      ...counts,
      entitiesReaching: results.crownJewels.reach.nodesWithRecords(),
      entitiesWritten: written.entitiesWritten,
      entitiesCleared: written.entitiesCleared,
    },
    reportedSeconds: chokePointsSeconds(results.crownJewels),
  };
};

/**
 * The crown jewels' part of a bounded run: the walk, A2, A3 and A7, and their results written. It
 * returns only what the rest of the run needs, so the graph the walk read and each entity's hops
 * to each crown jewel are freed before the passes begin.
 */
const writtenCrownJewelPart = async (context: RunContext, seconds: Record<string, number>) => {
  const { run, write, record, sampleMemory } = context;
  const part = await crownJewelPart(context, seconds);
  if (part.outcome !== 'completed') return part;
  const results = { crownJewelGraph: part.graph, crownJewels: part.crownJewels };

  const at = performance.now();
  const { entitiesWritten, written } = await writeCrownJewelResults(write, results, run);
  sampleMemory();
  const writeSeconds = round(secondsSince(at));
  record?.endStep('writeCrownJewels', {
    kind: 'write',
    algorithms: CROWN_JEWEL_ALGORITHMS,
    counts: { entitiesWritten },
  });
  record?.endPhase('writeCrownJewels');
  return {
    outcome: 'completed' as const,
    counts: part.counts,
    writeSeconds,
    summary: crownJewelSummary(results),
    kinds: part.graph.kinds,
    written,
    entitiesReaching: part.crownJewels.reach.nodesWithRecords(),
    reportedSeconds: chokePointsSeconds(part.crownJewels),
  };
};

/**
 * The bounded mode: the graph left in Elasticsearch as in the passes mode, with the same results,
 * and less held in Kibana at any moment. It writes the crown jewels' results as soon as it has
 * them and frees them, and writes in smaller requests. Before it reads anything it counts the
 * space's entities and records the job's estimate for that many beside what Kibana's container
 * has left. With a `memoryReserveMb` it also acts on what it records: it ends there if the
 * estimate doesn't fit, and watches the container as it goes, ending the run itself before the
 * container is killed.
 */
const runBounded = async (context: RunContext): Promise<Ended> => {
  const { config, mode, run, record, guard, relationshipsFormat, sampleMemory } = context;
  const { signal, relationshipsClient } = context.maintainer;
  const { requestsInFlight, maxEntities, estimatedBytesPerEntity } = config;
  const seconds: Record<string, number> = {};

  const entities = await relationshipsClient.withEntityRowsReader(
    { kinds: WALKED_KINDS, requestsInFlight, signal, onSearch: record?.search },
    (rows) => rows.countEntities()
  );
  const estimatedBytes = entities * estimatedBytesPerEntity;
  const fits = guard?.fits(estimatedBytes) ?? true;
  // The estimate is recorded whether or not the run would stop on it. The step line carries what
  // the container has left; its limit is 0 where there is none.
  record?.endStep('estimateMemory', {
    kind: 'read',
    counts: {
      entities,
      estimatedMB: megabytes(estimatedBytes),
      containerLimitMB: megabytes(readContainerMemory().limitBytes),
    },
  });
  record?.endPhase('estimate');
  if (entities > maxEntities) return { lastRun: { outcome: 'cap', entities } };
  if (guard && !fits) {
    return {
      lastRun: {
        outcome: 'memory_limit',
        where: 'the estimate, before anything was read',
        entities,
        estimatedMB: megabytes(estimatedBytes),
        availableMB: megabytes(guard.availableBytes()),
        containerLimitMB: megabytes(guard.limitBytes),
      },
    };
  }

  const write: WriteContext = {
    ...context.write,
    requestsInFlight: Math.min(requestsInFlight, BOUNDED_WRITES_IN_FLIGHT),
    flushBytes: BOUNDED_FLUSH_BYTES,
    onProgress: () => {
      record?.sample();
      guard?.check('the write');
    },
  };
  const bounded = { ...context, write };

  const reaching = await writtenCrownJewelPart(bounded, seconds);
  if (reaching.outcome !== 'completed') {
    return { lastRun: { outcome: reaching.outcome, ...reaching.counts } };
  }
  const passes = await wholeGraphPart(bounded, seconds);
  const counts = { ...reaching.counts, ...passes.counts };
  if (passes.outcome !== 'completed') return { lastRun: { outcome: 'cap', ...counts } };
  const { whole } = passes;
  const results = {
    entities: whole.nodes,
    risk: whole.risk,
    riskPasses: whole.riskPasses,
    cluster: whole.cluster,
    peerGroup: whole.peerGroup,
    component: whole.component,
  };

  const at = performance.now();
  const written = await writeWholeGraphResults(
    write,
    results,
    reaching.written,
    run,
    record && ((step) => record.endStep(step, { kind: 'write' }))
  );
  sampleMemory();
  const writeSeconds = {
    write_crown_jewels: reaching.writeSeconds,
    write: round(reaching.writeSeconds + secondsSince(at)),
  };

  await writeRunDocument(write, {
    '@timestamp': run.timestamp,
    calculation_run_id: run.runId,
    ...reaching.summary,
    ...wholeGraphSummary(results),
    outcome: 'completed',
    mode,
    relationships_format: relationshipsFormat,
    counts,
    kinds: reaching.kinds,
    seconds: { ...seconds, ...writeSeconds, total: round(secondsSince(context.startedAt)) },
    passes: whole.steps,
    memory: { rss_peak_bytes: context.rssPeakBytes() },
    settings: config,
  });
  record?.endStep('writeSummaries', { kind: 'write' });
  record?.endPhase('writeBack');
  return {
    lastRun: {
      outcome: 'completed',
      ...counts,
      entitiesReaching: reaching.entitiesReaching,
      entitiesWritten: written.entitiesWritten,
      entitiesCleared: written.entitiesCleared,
    },
    reportedSeconds: reaching.reportedSeconds,
  };
};

/**
 * The graph daily job: A2 to A8 on the space's graph (the walks back from every crown jewel, their
 * choke points, the fixes that cut the most attack paths, risk propagation, clustering, peer
 * groups and connected components). The space's mode setting says whether the graph is left in
 * Elasticsearch and read pass by pass, or read whole into memory, so one task serves a Kibana
 * shared with other work and a Kibana kept for this job. Either way, a space with more entities
 * than maxEntities, or a read of more than maxRelationshipsRead relationships, computes nothing.
 * The passes and memory modes write every result once, at the end; the bounded mode leaves the
 * graph in Elasticsearch too and writes the crown jewels' results as soon as it has them. With a
 * `memoryReserveMb` it also ends a run itself, with the outcome `memory_limit`, before Kibana's
 * container runs out of memory.
 */
export const createGraphDailyJobMaintainer =
  (config: GraphDailyJobConfig, getStartServices: StartServicesAccessor): MaintainerRun =>
  async (maintainer) => {
    const { status, signal, logger, esClient } = maintainer;
    const { namespace } = status.metadata;
    const { requestsInFlight } = config;
    const [mode, relationshipsFormat] = await Promise.all([
      readGraphDailyJobMode(getStartServices, namespace),
      readRelationshipsFormat(getStartServices, namespace),
    ]);
    const run = { runId: uuidv4(), timestamp: new Date().toISOString() };
    const startedAt = performance.now();
    logger.info(
      `Graph daily job run ${run.runId} started in ${mode} mode, relationships setting ${relationshipsFormat}`
    );

    // Measurement only, logged at info: nothing when the logger is set above it.
    const record = startRunRecord({ runId: run.runId, namespace, mode, settings: config, logger });

    // The most memory the Kibana process held at any step end.
    let rssPeakBytes = process.memoryUsage.rss();
    const sampleMemory = (): void => {
      rssPeakBytes = Math.max(rssPeakBytes, process.memoryUsage.rss());
    };

    const finish = (
      lastRun: RunResult,
      reportedSeconds?: Partial<Record<Algorithm, number>>
    ): MaintainerState => {
      const durationSeconds = Math.round(secondsSince(startedAt));
      logger.info(
        `Graph daily job run ${run.runId} ended: ${JSON.stringify({ ...lastRun, durationSeconds })}`
      );
      record?.finish({ relationships: relationshipsFormat, ...lastRun }, reportedSeconds);
      return {
        lastRun: {
          runId: run.runId,
          timestamp: run.timestamp,
          mode,
          relationships: relationshipsFormat,
          durationSeconds,
          ...lastRun,
        },
      };
    };

    try {
      const context: RunContext = {
        config,
        maintainer,
        relationshipsFormat,
        runId: run.runId,
        sampleMemory,
        record,
        // Only the bounded mode can stop itself, and only when told how much to keep free: left
        // at 0 it records what the container holds and runs on, as the other two modes do.
        guard:
          mode === 'bounded' && config.memoryReserveMb > 0
            ? memoryGuard(config.memoryReserveMb * MB)
            : undefined,
        mode,
        run,
        write: { esClient, namespace, requestsInFlight, signal },
        startedAt,
        rssPeakBytes: () => rssPeakBytes,
      };
      const { lastRun, reportedSeconds } = await (mode === 'bounded'
        ? runBounded(context)
        : runThenWrite(context));
      return finish(lastRun, reportedSeconds);
    } catch (error) {
      if (error instanceof GraphJobMemoryError) {
        // Ended, not failed: Task Manager would start a failed run again, into the same wall.
        logger.warn(`Graph daily job run ${run.runId} stopped itself: ${error.message}`);
        return finish({
          outcome: 'memory_limit',
          where: error.where,
          availableMB: megabytes(error.availableBytes),
          containerLimitMB: megabytes(error.limitBytes),
        });
      }
      logger.error(`Graph daily job run ${run.runId} failed: ${error.message}`);
      record?.finish({ outcome: 'failed', error: error.message });
      throw error;
    }
  };
