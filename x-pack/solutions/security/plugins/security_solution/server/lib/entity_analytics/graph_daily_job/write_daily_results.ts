/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { hashEuid } from '@kbn/entity-store/server';
import { NO_GROUP } from '@kbn/graph-algorithms';
import type { CrownJewelResults, DailyResults, NodeTable, WholeGraph } from '@kbn/graph-algorithms';

// The graph daily job's output. Every entity of the graph gets one document in the results index,
// keyed by its EUID, with every per-entity result: its hops and next entity to each crown jewel it
// reaches (A2), its risk (A4), cluster (A5), peer group (A6) and component (A8). The results that
// belong to the run and not to one entity go in one run document: each crown jewel's choke points
// (A3) and the fixes that cut the most attack paths (A7), with the counts and times of the run.
// Entity documents are written through the bulk helper with at most requestsInFlight requests open
// and 429s retried; documents an older run wrote for entities no longer in the graph are deleted
// after. Readers can see two runs mixed while the results are written.

export const getGraphDailyJobIndexName = (namespace: string): string =>
  `ea-graph.daily-job-latest-${namespace}`;

export const getGraphDailyJobRunsIndexName = (namespace: string): string =>
  `ea-graph.daily-job-runs-${namespace}`;

export interface GraphDailyJobEntity {
  readonly '@timestamp': string;
  readonly entity: { readonly id: string };
  readonly calculation_run_id: string;
  readonly graph: {
    /** Only on an entity that reaches a crown jewel. */
    readonly crown_jewels?: ReadonlyArray<{
      readonly entity_id: string;
      readonly hops: number;
      readonly next_entity_id: string;
    }>;
    /** Only above 0. */
    readonly risk?: number;
    readonly cluster: number;
    /** Only on an entity with a relationship of its own to compare. */
    readonly peer_group?: number;
    readonly component: number;
  };
}

interface LinkDetail {
  readonly from_entity_id: string;
  readonly kind: string;
  readonly to_entity_id: string;
}

export interface GraphDailyJobRun {
  readonly '@timestamp': string;
  readonly calculation_run_id: string;
  readonly reach: {
    /** Entities that reach at least one crown jewel. */
    readonly entities: number;
    /** Pairs of an entity and a crown jewel it reaches. */
    readonly pairs: number;
  };
  /** A3, a row per crown jewel. Null when the job was run without choke points. */
  readonly choke_points: ReadonlyArray<{
    readonly crown_jewel_entity_id: string;
    /** Entities that reach the crown jewel, itself left out. */
    readonly entities_reaching: number;
    readonly choke_links: number;
    /** The links that cut off the most entities, largest first. */
    readonly top_links: ReadonlyArray<LinkDetail & { readonly cut_off: number }>;
  }> | null;
  /** A7. */
  readonly fixes: {
    /** Pairs of an entity and a crown jewel it reaches, before any fix. */
    readonly pairs: number;
    readonly entities: number;
    readonly picks: ReadonlyArray<
      LinkDetail & {
        /** True when gain is the pairs this link alone cuts; false when it's the pairs crossing it. */
        readonly exact: boolean;
        readonly gain: number;
        readonly pairs_left: number;
        readonly entities_left: number;
      }
    >;
  };
  readonly risk: {
    readonly entities: number;
    readonly sum: number;
    readonly max: number;
    /** Passes risk propagation ran. */
    readonly passes: number;
  };
  readonly clusters: number;
  readonly peer_groups: number;
  readonly components: number;
}

/**
 * A run's results as the write takes them, whichever way the job read the graph.
 *
 * The per-entity results are numbered as `entities` numbers them. The crown jewel results are
 * numbered as their own graph numbers its nodes: the whole graph when the job held it, and then
 * `entities` is that graph's node table; or the part of the graph that reaches a crown jewel, when
 * the job read only that, and then an entity is found in it by its id.
 */
export interface GraphJobResults {
  readonly entities: NodeTable;
  readonly crownJewelGraph: WholeGraph;
  readonly crownJewels: CrownJewelResults;
  readonly risk: Float64Array;
  /** Passes risk propagation ran: fewer than asked when the risk settled first. */
  readonly riskPasses: number;
  readonly cluster: Uint32Array;
  readonly peerGroup: Uint32Array;
  readonly component: Uint32Array;
}

/** The results of a job that held the whole graph in memory. */
export const resultsOfWholeGraph = (graph: WholeGraph, results: DailyResults): GraphJobResults => ({
  entities: graph.nodes,
  crownJewelGraph: graph,
  crownJewels: results,
  risk: results.risk,
  riskPasses: results.riskPasses,
  cluster: results.cluster,
  peerGroup: results.peerGroup,
  component: results.component,
});

const keyword = { type: 'keyword' } as const;
const long = { type: 'long' } as const;

const ENTITY_MAPPINGS = {
  dynamic: 'strict',
  properties: {
    '@timestamp': { type: 'date' },
    entity: { properties: { id: keyword } },
    calculation_run_id: keyword,
    graph: {
      properties: {
        crown_jewels: {
          properties: { entity_id: keyword, hops: { type: 'short' }, next_entity_id: keyword },
        },
        risk: { type: 'double' },
        cluster: long,
        peer_group: long,
        component: long,
      },
    },
  },
} as const;

// A run document is read whole, by its run: only what finds a run is indexed.
const RUN_MAPPINGS = {
  dynamic: false,
  properties: {
    '@timestamp': { type: 'date' },
    calculation_run_id: keyword,
    outcome: keyword,
  },
} as const;

type Mappings = typeof ENTITY_MAPPINGS | typeof RUN_MAPPINGS;

/** Creates an index, or adds fields this version writes to one an older version made. */
const ensureIndex = async (
  esClient: ElasticsearchClient,
  index: string,
  mappings: Mappings,
  signal: AbortSignal
): Promise<void> => {
  if (await esClient.indices.exists({ index }, { signal })) {
    await esClient.indices.putMapping({ index, ...mappings }, { signal });
    return;
  }
  await esClient.indices.create({ index, mappings }, { signal, ignore: [400] });
};

/** Every entity's document, in the order the job numbered its entities. */
export const entityDocuments = function* (
  { entities, crownJewelGraph, crownJewels, risk, cluster, peerGroup, component }: GraphJobResults,
  { runId, timestamp }: { runId: string; timestamp: string }
): Generator<GraphDailyJobEntity> {
  const { reach } = crownJewels;
  const { nodes: reaching, fwd } = crownJewelGraph;
  const sameNumbers = reaching === entities;
  for (let node = 0; node < entities.size; node++) {
    const entityId = entities.id(node);
    const reachingNode = sameNumbers ? node : reaching.lookup(entityId);
    const records: Array<{ entity_id: string; hops: number; next_entity_id: string }> = [];
    if (reachingNode !== undefined) {
      for (let slot = reach.offsets[reachingNode]; slot < reach.offsets[reachingNode + 1]; slot++) {
        records.push({
          entity_id: reaching.id(reach.crownJewels[reach.jewel[slot]]),
          hops: reach.hops[slot],
          next_entity_id: reaching.id(reach.nextOf(fwd, reachingNode, slot)),
        });
      }
    }
    yield {
      '@timestamp': timestamp,
      entity: { id: entityId },
      calculation_run_id: runId,
      graph: {
        ...(records.length > 0 && { crown_jewels: records }),
        ...(risk[node] > 0 && { risk: risk[node] }),
        cluster: cluster[node],
        ...(peerGroup[node] !== NO_GROUP && { peer_group: peerGroup[node] }),
        component: component[node],
      },
    };
  }
};

/** How many different labels there are, leaving out `none`. Labels are mostly entity numbers. */
const distinct = (labels: Uint32Array, none?: number): number => {
  const seen = new Uint8Array(labels.length);
  const beyond = new Set<number>();
  let count = 0;
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (label === none) {
      // Not a label.
    } else if (label >= seen.length) {
      beyond.add(label);
    } else if (seen[label] === 0) {
      seen[label] = 1;
      count++;
    }
  }
  return count + beyond.size;
};

/** The run's own results: the choke points, the fixes, and what each per-entity result comes to. */
export const runDocument = (
  {
    crownJewelGraph,
    crownJewels,
    risk,
    riskPasses,
    cluster,
    peerGroup,
    component,
  }: GraphJobResults,
  { runId, timestamp }: { runId: string; timestamp: string }
): GraphDailyJobRun => {
  const { nodes, kinds } = crownJewelGraph;
  const { jewels, reach, chokePoints, fixes } = crownJewels;
  const link = (from: number, kind: number, to: number): LinkDetail => ({
    from_entity_id: nodes.id(from),
    kind: kinds[kind],
    to_entity_id: nodes.id(to),
  });
  let withRisk = 0;
  let riskSum = 0;
  let riskMax = 0;
  for (let node = 0; node < risk.length; node++) {
    if (risk[node] > 0) withRisk++;
    riskSum += risk[node];
    if (risk[node] > riskMax) riskMax = risk[node];
  }
  return {
    '@timestamp': timestamp,
    calculation_run_id: runId,
    reach: { entities: reach.nodesWithRecords(), pairs: reach.recordCount },
    // The job counts the crown jewels' choke points in the order it walked back from them.
    choke_points:
      chokePoints &&
      chokePoints.map((row, at) => ({
        crown_jewel_entity_id: nodes.id(jewels[at]),
        entities_reaching: row.nodes,
        choke_links: row.choke_links,
        top_links: row.top.map(({ from, kind, to, cut }) => ({
          ...link(from, kind, to),
          cut_off: cut,
        })),
      })),
    fixes: {
      pairs: fixes.pairs,
      entities: fixes.nodes,
      picks: fixes.picks.map(({ from, kind, to, exact, gain, pairsLeft, nodesLeft }) => ({
        ...link(from, kind, to),
        exact,
        gain,
        pairs_left: pairsLeft,
        entities_left: nodesLeft,
      })),
    },
    risk: { entities: withRisk, sum: riskSum, max: riskMax, passes: riskPasses },
    clusters: distinct(cluster),
    peer_groups: distinct(peerGroup, NO_GROUP),
    components: distinct(component),
  };
};

interface WriteContext {
  readonly esClient: ElasticsearchClient;
  readonly namespace: string;
  readonly requestsInFlight: number;
  readonly signal: AbortSignal;
}

export interface WriteDailyResultsResult {
  /** Entities given a document. */
  readonly entitiesWritten: number;
  /** Documents of entities an older run had and this one doesn't, which were deleted. */
  readonly entitiesCleared: number;
}

/** Writes one document per entity, and fails the run if any is refused. */
const writeEntities = async (
  { esClient, requestsInFlight, signal }: WriteContext,
  index: string,
  documents: Iterable<GraphDailyJobEntity>
): Promise<number> => {
  let firstFailure: string | undefined;
  const helper = esClient.helpers.bulk<GraphDailyJobEntity>(
    {
      // The helper takes an async iterator, not a plain one.
      datasource: (async function* () {
        yield* documents;
      })(),
      concurrency: requestsInFlight,
      refresh: false,
      onDocument: ({ entity }) => ({ index: { _index: index, _id: hashEuid(entity.id) } }),
      onDrop: ({ error }) => {
        firstFailure ??= error?.reason ?? 'unknown error';
      },
    },
    { signal }
  );
  const abort = () => helper.abort();
  signal.addEventListener('abort', abort, { once: true });
  try {
    const { successful, failed } = await helper;
    signal.throwIfAborted();
    if (failed > 0) {
      throw new Error(
        `Writing graph daily job results failed for ${failed} entities: ${firstFailure}`
      );
    }
    return successful;
  } finally {
    signal.removeEventListener('abort', abort);
  }
};

/**
 * Writes every entity's results, then removes what only an older run wrote. `onStep` is told as
 * each of the two ends, for a caller that times them.
 */
export const writeDailyResults = async (
  context: WriteContext,
  results: GraphJobResults,
  run: { runId: string; timestamp: string },
  onStep?: (step: 'writeDetails' | 'clearOlderRuns') => void
): Promise<WriteDailyResultsResult> => {
  const { esClient, namespace, signal } = context;
  const index = getGraphDailyJobIndexName(namespace);
  await ensureIndex(esClient, index, ENTITY_MAPPINGS, signal);

  const entitiesWritten = await writeEntities(context, index, entityDocuments(results, run));
  onStep?.('writeDetails');

  await esClient.indices.refresh({ index }, { signal });
  const { deleted = 0 } = await esClient.deleteByQuery(
    {
      index,
      query: { bool: { must_not: [{ term: { calculation_run_id: run.runId } }] } },
      conflicts: 'proceed',
      refresh: true,
    },
    { signal }
  );
  onStep?.('clearOlderRuns');
  return { entitiesWritten, entitiesCleared: deleted };
};

/** Writes a run's document, keyed by its run id. */
export const writeRunDocument = async (
  { esClient, namespace, signal }: WriteContext,
  document: GraphDailyJobRun & Readonly<Record<string, unknown>>
): Promise<void> => {
  const index = getGraphDailyJobRunsIndexName(namespace);
  await ensureIndex(esClient, index, RUN_MAPPINGS, signal);
  await esClient.index({ index, id: document.calculation_run_id, document }, { signal });
};
