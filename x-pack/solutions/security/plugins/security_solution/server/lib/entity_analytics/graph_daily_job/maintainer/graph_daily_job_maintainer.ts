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
import type { DailyStep, SharedPassesStep } from '@kbn/graph-algorithms';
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
import { newGraphReadStats, toGraphScan, toWholeGraphReader } from '../read_whole_graph';
import { startRunRecord, type Algorithm, type RunRecord } from '../run_record';
import {
  resultsOfWholeGraph,
  runDocument,
  writeDailyResults,
  writeRunDocument,
  type GraphJobResults,
} from '../write_daily_results';

export type GraphDailyJobConfig = ConfigType['entityAnalytics']['graphDailyJob'];
type MaintainerRun = RegisterEntityMaintainerConfig['run'];
type MaintainerContext = Parameters<MaintainerRun>[0];
type MaintainerState = Awaited<ReturnType<MaintainerRun>>;
type Counts = Readonly<Record<string, number>>;
type RunResult = { readonly outcome: string } & Readonly<Record<string, number | string>>;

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
}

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

/**
 * The graph left in Elasticsearch. A2, A3 and A7 run on what a walk back from the crown jewels
 * reads hop by hop, from the edges index or the arrays as the space's setting says. A4, A5, A6 and
 * A8 read every entity's relationship arrays again on each pass: they need each entity's
 * relationships together and the entities in the same order every time, which the arrays give and
 * the edges index doesn't.
 */
const computeInPasses = async ({
  config,
  maintainer: { signal, logger, crudClient, relationshipsClient },
  relationshipsFormat,
  runId,
  sampleMemory,
  record,
}: JobContext): Promise<Computed> => {
  const { requestsInFlight, maxEntities, maxRelationshipsRead, fixes, passes, riskTolerance } =
    config;
  const budget = eventLoopBudget(signal);
  const seconds: Record<string, number> = {};

  const crownJewelIds = await listCrownJewels(crudClient);
  record?.endStep('crownJewels', {
    kind: 'read',
    algorithms: CROWN_JEWEL_ALGORITHMS,
    counts: { crownJewels: crownJewelIds.length },
  });
  record?.endPhase('crownJewels');
  if (crownJewelIds.length === 0) return { outcome: 'no_crown_jewels', counts: {} };

  let at = performance.now();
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
        onHop: record?.hop,
      })
  );
  seconds.walk = round(secondsSince(at));
  sampleMemory();
  const walkCounts = {
    crownJewels: crownJewelIds.length,
    walkHops: walk.hops,
    walkRelationshipsRead: walk.edgesRead,
  };
  record?.endStep('walk', { kind: 'read', algorithms: CROWN_JEWEL_ALGORITHMS, counts: walkCounts });
  record?.endPhase('walk');
  if (walk.outcome === 'cap') return { outcome: 'cap', counts: walkCounts };

  const crownJewels = await crownJewelJob(walk.graph, undefined, {
    budget,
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

  at = performance.now();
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
          toGraphScan(rows),
          { riskPasses: passes, riskTolerance, clusterPasses: passes },
          {
            capacity: entities,
            maxLinks: maxRelationshipsRead,
            budget,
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
    return {
      outcome: 'cap',
      counts: { ...walkCounts, entities, relationshipsRead: error.linksRead },
    };
  }
  record?.endPhase('passes');
  if (!whole) return { outcome: 'cap', counts: { ...walkCounts, entities } };
  seconds.passes = round(secondsSince(at));

  return {
    outcome: 'completed',
    results: {
      entities: whole.nodes,
      crownJewelGraph: walk.graph,
      crownJewels,
      risk: whole.risk,
      riskPasses: whole.riskPasses,
      cluster: whole.cluster,
      peerGroup: whole.peerGroup,
      component: whole.component,
    },
    counts: {
      ...walkCounts,
      entities: whole.nodes.size,
      relationships: whole.links,
      relationshipsDropped: whole.linksDropped,
      relationshipReads: whole.linkPasses,
    },
    seconds,
    passes: whole.steps,
  };
};

/**
 * The graph daily job: A2 to A8 on the space's graph (the walks back from every crown jewel, their
 * choke points, the fixes that cut the most attack paths, risk propagation, clustering, peer
 * groups and connected components), every result written once. The space's mode setting says
 * whether the graph is left in Elasticsearch and read pass by pass, or read whole into memory, so
 * one task serves a Kibana shared with other work and a Kibana kept for this job. Either way, a
 * space with more entities than maxEntities, or a read of more than maxRelationshipsRead
 * relationships, computes and writes nothing.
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
      const context = {
        config,
        maintainer,
        relationshipsFormat,
        runId: run.runId,
        sampleMemory,
        record,
      };
      const computed = await (mode === 'memory'
        ? computeInMemory(context)
        : computeInPasses(context));
      if (computed.outcome !== 'completed') {
        return finish({ outcome: computed.outcome, ...computed.counts });
      }
      const { results, counts, seconds, passes } = computed;
      const computedAt = performance.now();

      const write = { esClient, namespace, requestsInFlight, signal };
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
        seconds: { ...seconds, write: round(writeSeconds), total: round(secondsSince(startedAt)) },
        ...(passes && { passes }),
        memory: { rss_peak_bytes: rssPeakBytes },
        settings: config,
      });
      record?.endStep('writeSummaries', { kind: 'write' });
      record?.endPhase('writeBack');
      // The choke points are counted inside the fixes' first round: their own time, per crown jewel.
      const chokePointsMs = results.crownJewels.chokePoints?.reduce((ms, row) => ms + row.ms, 0);
      return finish(
        {
          outcome: 'completed',
          ...counts,
          entitiesReaching: results.crownJewels.reach.nodesWithRecords(),
          entitiesWritten: written.entitiesWritten,
          entitiesCleared: written.entitiesCleared,
        },
        chokePointsMs === undefined ? undefined : { A3: chokePointsMs / 1000 }
      );
    } catch (error) {
      logger.error(`Graph daily job run ${run.runId} failed: ${error.message}`);
      record?.finish({ outcome: 'failed', error: error.message });
      throw error;
    }
  };
