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
  });
  const read = await readGraph(toWholeGraphReader(reader, stats), {
    maxNodes: maxEntities,
    maxEdgesRead: maxRelationshipsRead,
  });
  sampleMemory();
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
    },
  });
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
}: JobContext): Promise<Computed> => {
  const { requestsInFlight, maxEntities, maxRelationshipsRead, fixes, passes, riskTolerance } =
    config;
  const budget = eventLoopBudget(signal);
  const seconds: Record<string, number> = {};

  const crownJewelIds = await listCrownJewels(crudClient);
  if (crownJewelIds.length === 0) return { outcome: 'no_crown_jewels', counts: {} };

  let at = performance.now();
  const walk = await relationshipsClient.withReader(
    { format: relationshipsFormat, kinds: WALKED_KINDS, requestsInFlight, signal },
    (reader) =>
      readReachingGraph(toEdgeReader(reader), crownJewelIds, {
        maxEdgesRead: maxRelationshipsRead,
        signal,
      })
  );
  seconds.walk = round(secondsSince(at));
  sampleMemory();
  const walkCounts = {
    crownJewels: crownJewelIds.length,
    walkHops: walk.hops,
    walkRelationshipsRead: walk.edgesRead,
  };
  if (walk.outcome === 'cap') return { outcome: 'cap', counts: walkCounts };

  const crownJewels = await crownJewelJob(walk.graph, undefined, {
    budget,
    picks: fixes,
    onStep: (step, stepSeconds) => {
      seconds[STEP_FIELDS[step]] = round(stepSeconds);
      sampleMemory();
      logger.debug(`Graph daily job run ${runId} ${step}: ${stepSeconds.toFixed(1)} s`);
    },
  });

  at = performance.now();
  let entities = 0;
  let whole;
  try {
    whole = await relationshipsClient.withEntityRowsReader(
      { kinds: WALKED_KINDS, requestsInFlight, signal },
      async (rows) => {
        // Counted first: the tables are sized once, and a space past the cap isn't read at all.
        entities = await rows.countEntities();
        if (entities > maxEntities) return undefined;
        return sharedPasses(
          toGraphScan(rows),
          { riskPasses: passes, riskTolerance, clusterPasses: passes },
          {
            capacity: entities,
            maxLinks: maxRelationshipsRead,
            budget,
            onStep: ({ step, seconds: stepSeconds, links = 0 }) => {
              sampleMemory();
              logger.debug(
                `Graph daily job run ${runId} ${step}: ${stepSeconds.toFixed(1)} s, ${links} relationships`
              );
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

    // The most memory the Kibana process held at any step end.
    let rssPeakBytes = process.memoryUsage.rss();
    const sampleMemory = (): void => {
      rssPeakBytes = Math.max(rssPeakBytes, process.memoryUsage.rss());
    };

    const finish = (lastRun: RunResult): MaintainerState => {
      const durationSeconds = Math.round(secondsSince(startedAt));
      logger.info(
        `Graph daily job run ${run.runId} ended: ${JSON.stringify({ ...lastRun, durationSeconds })}`
      );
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
      const written = await writeDailyResults(write, results, run);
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
      return finish({
        outcome: 'completed',
        ...counts,
        entitiesReaching: results.crownJewels.reach.nodesWithRecords(),
        entitiesWritten: written.entitiesWritten,
        entitiesCleared: written.entitiesCleared,
      });
    } catch (error) {
      logger.error(`Graph daily job run ${run.runId} failed: ${error.message}`);
      throw error;
    }
  };
