/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Breadth-first walk over one neighbor array: over `fwd` it answers "what can this node reach",
 * over `rev`, "what can reach this node".
 *
 * Unlike Rust, a walk's result lives in its scratch arrays (12 bytes per node, held once) and
 * is valid until the scratch walks again: one thread, one walk at a time, nothing allocated per
 * walk but the level list. `copyWalk` keeps one.
 */
import type { Csr } from './csr';
import { NO_BUDGET, runToEnd, runWithin } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import { NO_NODE } from './id_table';
import type { NodeId } from './id_table';

/** One bit per node. */
export class BitSet {
  readonly words: Uint32Array;

  constructor(len: number) {
    this.words = new Uint32Array(Math.ceil(len / 32));
  }

  clear(): void {
    this.words.fill(0);
  }

  /** Set bit `i`; true if it was clear before. */
  insert(i: number): boolean {
    const word = this.words[i >>> 5];
    const bit = 1 << (i & 31);
    if ((word & bit) !== 0) return false;
    this.words[i >>> 5] = word | bit;
    return true;
  }

  contains(i: number): boolean {
    return (this.words[i >>> 5] & (1 << (i & 31))) !== 0;
  }
}

/** A walk's working memory, reused from walk to walk: 12 bytes and 1 bit per node. */
export class WalkScratch {
  readonly visited: BitSet;
  /** Where each visited node sits in `nodes`; read only for visited nodes, never cleared. */
  readonly position: Uint32Array;
  readonly nodes: Uint32Array;
  readonly parents: Uint32Array;

  constructor(nodeCount: number) {
    this.visited = new BitSet(nodeCount);
    this.position = new Uint32Array(nodeCount);
    this.nodes = new Uint32Array(nodeCount);
    this.parents = new Uint32Array(nodeCount);
  }

  bytes(): number {
    return this.visited.words.byteLength + 3 * this.position.byteLength;
  }
}

/** What a walk reached. */
export interface Walk {
  /** Reached nodes in the order found: the starts first, then hop 1, hop 2, ... */
  nodes: Uint32Array;
  /** For each entry of `nodes`, the node it was reached from; `NO_NODE` for a start. On a
   * backward walk from a crown jewel this is the next hop toward it. */
  parents: Uint32Array;
  /** `levelStarts[h] .. levelStarts[h + 1]` are the positions in `nodes` at `h` hops. */
  levelStarts: number[];
  /** Neighbor entries read: the degree of every reached node, added up. */
  edgesRead: number;
}

export const maxHops = (w: Walk): number => w.levelStarts.length - 2;
export const reached = (w: Walk): number => w.nodes.length - w.levelStarts[1];

/** A walk that outlives its scratch. */
export const copyWalk = (w: Walk): Walk => ({
  nodes: w.nodes.slice(),
  parents: w.parents.slice(),
  levelStarts: [...w.levelStarts],
  edgesRead: w.edgesRead,
});

/**
 * Walk breadth-first from `starts` until nothing new is found. A node's parent is the node one
 * hop closer with the smallest `rank`, not whichever found it first (decision 18).
 */
export function walk(
  csr: Csr,
  starts: Iterable<NodeId>,
  rank: Uint32Array,
  scratch: WalkScratch
): Walk {
  return runToEnd(walkSteps(csr, starts, rank, scratch, NO_BUDGET));
}

/** `walk`, pausing once `budget` is spent: run it with `runWithin`, or inside another algorithm's steps. */
export function* walkSteps(
  csr: Csr,
  starts: Iterable<NodeId>,
  rank: Uint32Array,
  scratch: WalkScratch,
  budget: EventLoopBudget
): Steps<Walk> {
  if (rank.length !== csr.nodeCount) throw new Error('one rank per node');
  const { visited, position, nodes, parents } = scratch;
  const { offsets, targets } = csr;
  const words = visited.words;
  visited.clear();
  let len = 0;
  for (const start of starts) {
    if (visited.insert(start)) {
      position[start] = len;
      nodes[len] = start;
      parents[len++] = NO_NODE;
    }
  }
  const levelStarts = [0, len];
  let head = 0;
  let edgesRead = 0;
  for (;;) {
    const levelEnd = len;
    while (head < levelEnd) {
      if (budget.spent()) yield;
      const from = nodes[head++];
      const first = offsets[from];
      const end = offsets[from + 1];
      edgesRead += end - first;
      for (let e = first; e < end; e++) {
        const to = targets[e];
        const word = words[to >>> 5];
        const bit = 1 << (to & 31);
        if ((word & bit) === 0) {
          words[to >>> 5] = word | bit;
          position[to] = len;
          nodes[len] = to;
          parents[len++] = from;
        } else {
          // Found again from the same hop: keep the parent that ranks first.
          const at = position[to];
          if (at >= levelEnd && rank[from] < rank[parents[at]]) parents[at] = from;
        }
      }
    }
    if (len === levelEnd) break;
    levelStarts.push(len);
  }
  return {
    nodes: nodes.subarray(0, len),
    parents: parents.subarray(0, len),
    levelStarts,
    edgesRead,
  };
}

/** One walk per start, each copied out: for tests and small graphs. */
export function walkEach(csr: Csr, starts: readonly NodeId[], rank: Uint32Array): Walk[] {
  const scratch = new WalkScratch(csr.nodeCount);
  return starts.map((start) => copyWalk(walk(csr, [start], rank, scratch)));
}

/** What a walk read and reached, as `@kbn/graph-algorithms`'s `WalkResult` names it, beside the walk itself. */
export interface WalkResult extends Walk {
  /** Nodes that reach a seed, the seeds left out. */
  reached: number;
  /** Hops from the furthest node reached. */
  maxHops: number;
}

/** A walk's buffers for one graph, made once and reused, as `@kbn/graph-algorithms`'s `walkBuffers`. */
export const walkBuffers = (graph: { nodeCount: number }): WalkScratch =>
  new WalkScratch(graph.nodeCount);

/**
 * Walk back from a seed, or from several at once, in `@kbn/graph-algorithms`'s calling shape: async,
 * giving the event loop a turn once `budget` is spent (none when left out). Every node that can reach
 * a seed, with its hops and its next node toward it; the answer lives in the buffers until the next
 * walk. Unlike that package's, of a node's next nodes it keeps the one of smallest rank (decision
 * 18), so it gives Rust's answer, and it returns the walk rather than leaving `hops` and `next` in
 * the buffers.
 */
export async function reverseWalk(
  graph: { rev: Csr; rank: Uint32Array },
  seeds: NodeId | readonly NodeId[],
  buffers: WalkScratch,
  budget: EventLoopBudget = NO_BUDGET
): Promise<WalkResult> {
  const found = await runWithin(
    walkSteps(graph.rev, typeof seeds === 'number' ? [seeds] : seeds, graph.rank, buffers, budget),
    budget
  );
  return { ...found, reached: reached(found), maxHops: maxHops(found) };
}
