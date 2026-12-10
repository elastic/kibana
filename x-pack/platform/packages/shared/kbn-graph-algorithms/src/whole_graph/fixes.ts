/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The fixes that cut the most attack paths, picked greedily (Rust SPEC.md, decision 31). A port
 * of `coprocessor/rust/src/algo/fixes.rs`.
 *
 * An attack path is a pair: a node and a crown jewel it can reach. A fix removes one link. Each
 * round runs the choke points of every crown jewel on the graph as it now is. A choke link's
 * `cut` is exactly the pairs its crown jewel loses if that link alone goes, so adding `cut` over
 * the crown jewels gives every link's exact gain; the largest is removed and the next round
 * starts. When no link has a gain, every node has a second route, and the round falls back to
 * the link the most pairs cross on their next hops: a guess, marked as one.
 *
 * Greedy does not find the best set. The problem is NP-hard and a link's gain can grow as other
 * links go, so the known bound for greedy does not hold (Rust SPEC.md, below decision 31).
 *
 * It runs over any two neighbor arrays: the whole graph of the co-processor, or the links a
 * Kibana loop's walk kept (`src/walks/backFixes.ts`).
 */
import type { Graph } from './graph';
import type { MemoryRow } from './types';
import type { Csr } from './csr';
import { compareIds } from './id_table';
import type { NodeId } from './id_table';
import { DomScratch, chokePointsSteps } from './dominators';
import { NO_BUDGET } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import type { ChokePoints, LinkArrays } from './dominators';
import { BitSet, WalkScratch, walkSteps } from './walk';

/** One picked link, and what was left once it was gone. */
export interface Fix {
  /** The link as stored, in attack direction. */
  from: NodeId;
  to: NodeId;
  kind: number;
  /** True when `gain` is the pairs this link alone cuts. False when no link cut any pair and this one was picked as the link the most pairs cross on their next hops. */
  exact: boolean;
  /** Pairs cut when `exact`, pairs crossing otherwise. */
  gain: number;
  /** Pairs of a node and a crown jewel it reaches, counted on the graph without this link and the ones picked before it. */
  pairsLeft: number;
  /** Nodes that still reach a crown jewel other than themselves, counted the same way. */
  nodesLeft: number;
}

/** What the greedy picks found. */
export interface Fixes {
  /** Pairs before any fix. */
  pairs: number;
  /** Nodes that reach a crown jewel other than themselves, before any fix. */
  nodes: number;
  /** The picks in order. Fewer than asked when no pair is left. */
  picks: Fix[];
  /** Neighbor entries read by every round. */
  edgesRead: number;
  /** The most bytes held beside the graph: the gains, the copy of the graph without the picked links, and the working memory. */
  workingBytes: number;
  /** `workingBytes` structure by structure, named `fixes.<buffer>`, at the moment it was largest. */
  working: MemoryRow[];
}

/** What settles equal gains: each node's place in entity id order, and each kind's name. */
export interface FixOrder {
  rank: Uint32Array;
  kinds: readonly string[];
}

export const graphOrder = (graph: Graph): FixOrder => ({ rank: graph.rank, kinds: graph.kinds });

/** Where the rounds stop for whoever drives them: after one crown jewel, and at the end of a count. */
export type FixEvent = 'jewel' | 'counted';

/**
 * Told each crown jewel's choke points in the first count, on the graph as given, before the count
 * reads them: the daily job takes its choke points from there (SPEC.md, L18). `found` lives in
 * `scratch` and is valid until the next crown jewel; `ms` is the algorithm's time alone.
 */
export type FirstCount = (
  jewel: NodeId,
  found: ChokePoints,
  ms: number,
  scratch: DomScratch
) => void;

const bytesOf = (csr: Csr): number =>
  csr.offsets.byteLength + csr.targets.byteLength + csr.kinds.byteLength;
const copyRows = (arrays: LinkArrays): MemoryRow[] => [
  ...arrays.fwd.memory('fixes.copy.fwd'),
  ...arrays.rev.memory('fixes.copy.rev'),
];

/** Working memory of the rounds: 8 bytes per link and about 4 per node, 12 more per node once a round has to guess. */
class Rounds {
  /** Per link of the current `fwd`, in its edge order: the pairs it cuts, or crosses. Whole numbers, exact to 2^53. */
  gain = new Float64Array(0);
  /** Nodes that reach some crown jewel in the round being counted. */
  readonly reaching: BitSet;
  readonly dom: DomScratch;
  /** Made the first time a round has to guess. */
  walk: WalkScratch | undefined;
  /** Scratch for one walk: per position, the nodes whose next hops pass through it. */
  through = new Uint32Array(0);
  edgesRead = 0;
  pairs = 0;
  nodes = 0;
  /** The most nodes one crown jewel's choke points reached, crown jewel included: what the dominators' scratch has used of its room. */
  mostReached = 0;

  constructor(nodeCount: number) {
    this.reaching = new BitSet(nodeCount);
    this.dom = new DomScratch(nodeCount);
  }

  bytes(): number {
    return (
      this.gain.byteLength +
      this.reaching.words.byteLength +
      this.dom.bytes() +
      (this.walk?.bytes() ?? 0) +
      this.through.byteLength
    );
  }

  /** `bytes()` structure by structure; the dominators' scratch with what its largest run used of its room. */
  rows(): MemoryRow[] {
    const domUsed =
      this.dom.number.byteLength + Math.min(this.mostReached, this.dom.room) * (17 * 4 + 1);
    return [
      { name: 'fixes.gain', bytes: this.gain.byteLength },
      { name: 'fixes.reaching', bytes: this.reaching.words.byteLength },
      {
        name: 'fixes.dominators_scratch',
        bytes: this.dom.bytes(),
        ...(domUsed < this.dom.bytes() ? { used: domUsed } : {}),
      },
      ...(this.walk === undefined
        ? []
        : [{ name: 'fixes.walk_scratch', bytes: this.walk.bytes() }]),
      ...(this.through.byteLength === 0
        ? []
        : [{ name: 'fixes.through', bytes: this.through.byteLength }]),
    ];
  }

  /**
   * Count the pairs and the nodes that reach a crown jewel, and leave every link's exact gain in
   * `gain`: its `cut` as a choke link, added over the crown jewels.
   */
  *count(
    arrays: LinkArrays,
    jewels: readonly NodeId[],
    observe: FirstCount | undefined,
    budget: EventLoopBudget
  ): Steps<void, FixEvent> {
    this.gain = new Float64Array(arrays.fwd.edgeCount);
    this.reaching.clear();
    this.pairs = 0;
    this.nodes = 0;
    for (const jewel of jewels) {
      const began = observe === undefined ? 0 : performance.now();
      const found = yield* chokePointsSteps(arrays, jewel, this.dom, budget);
      observe?.(jewel, found, performance.now() - began, this.dom);
      const order = found.dominators.order;
      if (order.length > this.mostReached) this.mostReached = order.length;
      this.edgesRead += found.dominators.edgesRead;
      this.pairs += order.length - 1;
      for (let w = 1; w < order.length; w++) if (this.reaching.insert(order[w])) this.nodes++;
      const { length, edge, cut } = found.links;
      for (let i = 0; i < length; i++) this.gain[edge[i]] += cut[i];
      yield 'jewel';
    }
    yield 'counted';
  }

  /**
   * Leave in `gain`, for every link, the pairs whose next hops cross it: for each crown jewel,
   * the nodes behind each link of the walk back from it.
   */
  *countCrossing(
    arrays: LinkArrays,
    jewels: readonly NodeId[],
    rank: Uint32Array,
    budget: EventLoopBudget
  ): Steps<void> {
    const { offsets, targets } = arrays.fwd;
    this.walk ??= new WalkScratch(arrays.fwd.nodeCount);
    const position = this.walk.position;
    this.gain.fill(0);
    for (const jewel of jewels) {
      const found = yield* walkSteps(arrays.rev, [jewel], rank, this.walk, budget);
      const { nodes, parents } = found;
      this.edgesRead += found.edgesRead;
      if (this.through.length < nodes.length) this.through = new Uint32Array(nodes.length);
      const through = this.through.fill(1, 0, nodes.length);
      // A node is found after its next hop, so one pass from the end completes every node's
      // count before it is added to the next hop's.
      for (let at = nodes.length - 1; at >= 1; at--) {
        if (budget.spent()) yield;
        const [node, next] = [nodes[at], parents[at]];
        let slot = offsets[node];
        while (targets[slot] !== next) slot++;
        this.gain[slot] += through[at];
        through[position[next]] += through[at];
      }
    }
  }

  /**
   * The place in `fwd`'s edge arrays of the link with the largest gain, or -1 if none has one.
   * Equal gains go to the smaller rank of `from`, then of `to`, then the kind's name.
   */
  *best(fwd: Csr, order: FixOrder, budget: EventLoopBudget): Steps<number> {
    const { offsets, targets, kinds } = fwd;
    const { rank, kinds: names } = order;
    const gain = this.gain;
    let [best, bestFrom, most] = [-1, 0, 0];
    for (let from = 0; from < fwd.nodeCount; from++) {
      if (budget.spent()) yield;
      for (let e = offsets[from]; e < offsets[from + 1]; e++) {
        if (gain[e] < most || gain[e] === 0) continue;
        const first =
          gain[e] > most ||
          rank[from] < rank[bestFrom] ||
          (from === bestFrom &&
            (rank[targets[e]] < rank[targets[best]] ||
              (targets[e] === targets[best] &&
                compareIds(names[kinds[e]] ?? '', names[kinds[best]] ?? '') < 0)));
        if (first) [best, bestFrom, most] = [e, from, gain[e]];
      }
    }
    return best;
  }
}

/** The node whose neighbors hold edge slot `slot`. */
function ownerOf(fwd: Csr, slot: number): NodeId {
  const offsets = fwd.offsets;
  let [low, high] = [0, fwd.nodeCount - 1];
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (offsets[middle] <= slot) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Pick up to `picks` links, one at a time, each the link that cuts the most pairs on the graph
 * without the links picked before it. A generator, so a host that shares its thread can give it
 * back between crown jewels (the events) or once `budget` is spent (an `undefined`, none without
 * a budget); `greedyFixes` runs it straight through.
 */
export function fixRounds(
  graph: LinkArrays,
  jewels: readonly NodeId[],
  picks: number,
  order: FixOrder,
  firstCount?: FirstCount
): Generator<FixEvent, Fixes, void>;
export function fixRounds(
  graph: LinkArrays,
  jewels: readonly NodeId[],
  picks: number,
  order: FixOrder,
  firstCount: FirstCount | undefined,
  budget: EventLoopBudget
): Steps<Fixes, FixEvent>;
export function* fixRounds(
  graph: LinkArrays,
  jewels: readonly NodeId[],
  picks: number,
  order: FixOrder,
  firstCount?: FirstCount,
  budget: EventLoopBudget = NO_BUDGET
): Steps<Fixes, FixEvent> {
  const rounds = new Rounds(graph.fwd.nodeCount);
  // The graph without the picked links; the given graph itself until the first pick.
  let now: LinkArrays = graph;
  yield* rounds.count(now, jewels, firstCount, budget);
  const found: Fixes = {
    pairs: rounds.pairs,
    nodes: rounds.nodes,
    picks: [],
    edgesRead: 0,
    workingBytes: rounds.bytes(),
    working: rounds.rows(),
  };
  while (found.picks.length < picks && rounds.pairs > 0) {
    let exact = true;
    let at = yield* rounds.best(now.fwd, order, budget);
    if (at < 0) {
      exact = false;
      yield* rounds.countCrossing(now, jewels, order.rank, budget);
      at = yield* rounds.best(now.fwd, order, budget);
    }
    if (at < 0) throw new Error('a pair is left but no link is crossed');
    const [from, to, kind, gain] = [
      ownerOf(now.fwd, at),
      now.fwd.targets[at],
      now.fwd.kinds[at],
      rounds.gain[at],
    ];
    const [fwd, rev] = [now.fwd.without(from, to, kind), now.rev.without(to, from, kind)];
    if (fwd === null || rev === null) throw new Error('the picked link is not in both arrays');
    now = { fwd, rev };
    yield* rounds.count(now, jewels, undefined, budget);
    const held = rounds.bytes() + bytesOf(fwd) + bytesOf(rev);
    if (held > found.workingBytes)
      [found.workingBytes, found.working] = [held, [...rounds.rows(), ...copyRows(now)]];
    found.picks.push({
      from,
      to,
      kind,
      exact,
      gain,
      pairsLeft: rounds.pairs,
      nodesLeft: rounds.nodes,
    });
  }
  found.edgesRead = rounds.edgesRead;
  return found;
}

/**
 * The same in one go. `counted` is called at the end of every count: the first one, then one per
 * pick; `firstCount` is told each crown jewel's choke points in the first count.
 */
export function greedyFixes(
  graph: LinkArrays,
  jewels: readonly NodeId[],
  picks: number,
  order: FixOrder,
  counted?: () => void,
  firstCount?: FirstCount
): Fixes {
  const rounds = fixRounds(graph, jewels, picks, order, firstCount);
  for (;;) {
    const step = rounds.next();
    if (step.done) return step.value;
    if (step.value === 'counted') counted?.();
  }
}
