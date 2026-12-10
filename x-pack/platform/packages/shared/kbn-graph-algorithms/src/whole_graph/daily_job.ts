/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The daily job in memory (Rust SPEC.md, decision 36; `experiments/daily-a2-a8.toml`): seven
 * algorithms back to back on one graph, named as on the docs pages, every result kept for one write.
 *
 *   A2 walk back from each crown jewel: each node's hops and next node to every crown jewel it reaches
 *   A7 the links whose removal cuts the most attack paths, with A3, the choke points, from its first round
 *   A4 risk propagation, A5 clusters, A6 peer groups, A8 components
 *
 * Async, as `@kbn/graph-algorithms`'s `multiSeedWalk`: with a `budget` every algorithm gives the
 * event loop a turn once its slice is spent, and an abort stops the job at its next turn; with none,
 * it runs straight through on the caller's thread. Either way the results are the same, bit for bit.
 * With a cap, a graph past it gives the cap outcome and nothing is computed.
 */
import { ChokeRun } from './choke_points';
import type { JewelChoke } from './choke_points';
import { weakComponentsSteps } from './components';
import { NO_BUDGET, runWithin } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import { fixRounds, graphOrder } from './fixes';
import type { FixEvent, Fixes } from './fixes';
import type { Graph } from './graph';
import type { NodeId } from './id_table';
import { jewelsFromIds, markedJewels } from './jewels';
import { ReachIndex } from './node_reach';
import { peerGroupsSteps } from './peer_groups';
import type { PeerRule } from './peer_groups';
import { hashedRiskSeedsSteps, labelPropagationSteps, propagateRiskSteps } from './propagation';
import { readGraph } from './read_graph';
import { pastCap } from './types';
import type { Capped, EdgeReader, GraphLimits, ResultsWriter } from './types';

/** The job's steps, by the names the co-processor's report gives them. */
export type DailyStep =
  | 'crown-jewel-walks'
  | 'fixes'
  | 'risk-propagation'
  | 'clusters'
  | 'peer-groups'
  | 'components';

export interface DailyJobOptions extends GraphLimits {
  /** Give the event loop a turn once each slice is spent (`eventLoopBudget(signal)`). Left out, the job runs straight through. */
  budget?: EventLoopBudget;
  /** Links A7 picks. 10 when left out. */
  picks?: number;
  /** A3 from A7's first round. True when left out. */
  chokePoints?: boolean;
  /** Each node's risk before the passes. The test's rule from the ids (`hashedRiskSeeds`) when left out. */
  riskSeeds?: Float64Array;
  /** The most passes of A4. 20 when left out. */
  riskPasses?: number;
  /**
   * A4 stops after the first pass that moves no node's risk by more than this share of the largest
   * risk. 0 when left out: every pass is run.
   */
  riskTolerance?: number;
  /** The most passes of A5; it stops sooner once no label changes. 20 when left out. */
  clusterPasses?: number;
  /** How A6 builds and compares signatures. `daily-a2-a8`'s rule when left out. */
  peers?: PeerRule;
  /** Called after each step with its seconds, for a caller that times them. */
  onStep?: (step: DailyStep, seconds: number) => void;
  /** Called between walks, passes and rounds: where a caller reads its memory. */
  tick?: () => void;
}

/** Every result of the daily job, one value per node where it is a per-node result. */
export interface DailyResults {
  /** The crown jewels walked from, in entity id order. */
  readonly jewels: readonly NodeId[];
  /** A2: each node's hops and next node to every crown jewel it reaches. */
  readonly reach: ReachIndex;
  /** A3: a row per crown jewel, or null when not asked for. */
  readonly chokePoints: readonly JewelChoke[] | null;
  /** A7. */
  readonly fixes: Fixes;
  /** A4: each node's risk, and the passes it took. */
  readonly risk: Float64Array;
  readonly riskPasses: number;
  /** A5: each node's cluster label. */
  readonly cluster: Uint32Array;
  /** A6: each node's peer group, `NO_GROUP` for a node with no link out. */
  readonly peerGroup: Uint32Array;
  /** A8: each node's weakly connected component. */
  readonly component: Uint32Array;
}

/** The daily job's results, or the cap outcome with no results. */
export type DailyOutcome = ({ readonly outcome: 'completed' } & DailyResults) | Capped;

export const DAILY_PEERS: PeerRule = { hashes: 16, rows: 2, minShare: 0.5, seed: 1 };

/**
 * Run A2 to A8 on the graph. Crown jewels by entity id; left out, the ones the graph marks.
 * Every result is what the algorithm gives alone on the same graph.
 */
export async function dailyJob(
  graph: Graph,
  jewelIds?: readonly string[],
  options: DailyJobOptions = {}
): Promise<DailyOutcome> {
  const edges = graph.fwd.edgeCount;
  if (pastCap(options, graph.nodeCount, edges))
    return { outcome: 'cap', nodesRead: graph.nodeCount, edgesRead: edges };
  const budget = options.budget ?? NO_BUDGET;
  const results = await runWithin(dailySteps(graph, jewelIds, options, budget), budget);
  return { outcome: 'completed', ...results };
}

/** The job as one piece of work that pauses once `budget` is spent. */
function* dailySteps(
  graph: Graph,
  jewelIds: readonly string[] | undefined,
  options: DailyJobOptions,
  budget: EventLoopBudget
): Steps<DailyResults> {
  const tick = options.tick ?? (() => {});
  let began = performance.now();
  const done = (step: DailyStep) => {
    const now = performance.now();
    options.onStep?.(step, (now - began) / 1000);
    began = now;
  };
  const { jewels, reach, chokePoints, fixes } = yield* crownJewelSteps(
    graph,
    jewelIds,
    options,
    budget,
    tick,
    done
  );

  const seeds = options.riskSeeds ?? (yield* hashedRiskSeedsSteps(graph.nodes, budget));
  const propagated = yield* propagateRiskSteps(
    graph.fwd,
    graph.rev,
    seeds,
    options.riskPasses ?? 20,
    tick,
    budget,
    options.riskTolerance ?? 0
  );
  const [risk, riskPasses] = [propagated.risk, propagated.passMs.length];
  done('risk-propagation');

  const cluster = (yield* labelPropagationSteps(
    graph.fwd,
    graph.rev,
    graph.rank,
    options.clusterPasses ?? 20,
    tick,
    budget
  )).label;
  done('clusters');

  const peerGroup = (yield* peerGroupsSteps(graph, options.peers ?? DAILY_PEERS, budget)).group;
  done('peer-groups');

  const component = (yield* weakComponentsSteps(graph.fwd, budget)).label;
  done('components');

  return { jewels, reach, chokePoints, fixes, risk, riskPasses, cluster, peerGroup, component };
}

/** What the crown jewel algorithms leave: A2, and A7 with A3 from its first round. */
export type CrownJewelResults = Pick<DailyResults, 'jewels' | 'reach' | 'chokePoints' | 'fixes'>;

/** The options of the daily job that the crown jewel algorithms take. */
export type CrownJewelJobOptions = Pick<
  DailyJobOptions,
  'budget' | 'picks' | 'chokePoints' | 'onStep' | 'tick'
>;

/** A2, then A7 with A3 from its first round, as one piece of work that pauses once `budget` is spent. */
function* crownJewelSteps(
  graph: Graph,
  jewelIds: readonly string[] | undefined,
  options: CrownJewelJobOptions,
  budget: EventLoopBudget,
  tick: () => void,
  done: (step: DailyStep) => void
): Steps<CrownJewelResults> {
  const jewels =
    jewelIds === undefined ? markedJewels(graph.nodes) : jewelsFromIds(graph.nodes, jewelIds);

  const reach = yield* ReachIndex.walkBackSteps(graph, jewels, tick, budget);
  done('crown-jewel-walks');

  const run = options.chokePoints === false ? null : new ChokeRun(graph);
  const chokePoints: JewelChoke[] | null = run && [];
  const firstCount = run
    ? (_jewel: NodeId, found: Parameters<ChokeRun['record']>[0], ms: number) =>
        void chokePoints!.push(run.record(found, ms))
    : undefined;
  const fixes = yield* counted(
    fixRounds(graph, jewels, options.picks ?? 10, graphOrder(graph), firstCount, budget),
    tick
  );
  done('fixes');

  return { jewels, reach, chokePoints, fixes };
}

/**
 * The crown jewel algorithms alone: the walks back from each crown jewel (A2), the fixes that cut
 * the most attack paths (A7) and the choke points from their first round (A3). They read only what
 * reaches a crown jewel, so on a graph that holds every node that reaches one, with every link
 * into it, they give what they give on the whole graph. Crown jewels by entity id; left out, the
 * ones the graph marks.
 */
export async function crownJewelJob(
  graph: Graph,
  jewelIds?: readonly string[],
  options: CrownJewelJobOptions = {}
): Promise<CrownJewelResults> {
  const budget = options.budget ?? NO_BUDGET;
  let began = performance.now();
  const done = (step: DailyStep) => {
    const now = performance.now();
    options.onStep?.(step, (now - began) / 1000);
    began = now;
  };
  const steps = crownJewelSteps(graph, jewelIds, options, budget, options.tick ?? (() => {}), done);
  return runWithin(steps, budget);
}

/** The fixes' rounds with each count's end told to `counted`, as `greedyFixes` does, and their pauses passed on. */
function* counted(rounds: Steps<Fixes, FixEvent>, onCounted: () => void): Steps<Fixes> {
  for (;;) {
    const step = rounds.next();
    if (step.done) return step.value;
    if (step.value === undefined) yield;
    else if (step.value === 'counted') onCounted();
  }
}

/** The read, the job and the write, or the cap outcome: nothing is computed or written from part of a graph. */
export type DailyRun<Stats> =
  | {
      readonly outcome: 'completed';
      readonly graph: Graph;
      readonly results: DailyResults;
      readonly written: Stats;
    }
  | Capped;

/** Read the graph within the options' cap, run the daily job on it, and hand every result to the writer, once. */
export async function runDaily<Stats>(
  reader: EdgeReader,
  writer: ResultsWriter<Stats>,
  jewelIds?: readonly string[],
  options: DailyJobOptions = {}
): Promise<DailyRun<Stats>> {
  const limits = {
    ...(options.maxNodes === undefined ? {} : { maxNodes: options.maxNodes }),
    ...(options.maxEdgesRead === undefined ? {} : { maxEdgesRead: options.maxEdgesRead }),
  };
  const read = await readGraph(reader, limits);
  if (read.outcome === 'cap') return read;
  const job = await dailyJob(read.graph, jewelIds, options);
  if (job.outcome === 'cap') return job;
  const { outcome: _outcome, ...results } = job;
  return {
    outcome: 'completed',
    graph: read.graph,
    results,
    written: await writer.write(read.graph, results),
  };
}
