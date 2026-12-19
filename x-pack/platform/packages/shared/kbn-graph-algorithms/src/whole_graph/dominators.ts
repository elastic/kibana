/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Choke points: the nodes and links every path to a crown jewel passes through
 * (`docs/core-graph.html`, section 2). A port of `coprocessor/rust/src/algo/dominators.rs`.
 *
 * For one crown jewel, the flow graph is the graph turned around and rooted at the crown jewel:
 * its nodes are everything that can reach the crown jewel. Node `d` dominates node `n` when every
 * path from `n` to the crown jewel passes through `d`. Lengauer–Tarjan (the simple version, with
 * path compression) finds each node's immediate dominator in near-linear time.
 *
 * It runs straight over the two neighbor arrays: a node's successors in the flow graph are its
 * `rev` neighbors, its predecessors are its `fwd` neighbors that can reach the crown jewel.
 * Nothing is copied but a few numbers per reached node, in typed arrays, and nothing recurses.
 *
 * Every array it works in, results included, lives in the scratch and is reused from crown jewel
 * to crown jewel, so a crown jewel allocates nothing once the scratch has room. Rust allocates per
 * crown jewel and its allocator hands the same memory back; in Kibana a fresh set of arrays per
 * crown jewel meant a major garbage collection over Kibana's whole heap per crown jewel, which
 * nearly doubled the time with a 2 GB heap (laptop check, 2026-12-02). So a result is a view into
 * the scratch, valid until the next call with the same scratch: copy what must outlive it.
 *
 * Choke links are then read off the result with no midpoint nodes (Rust SPEC.md, decision 8):
 * a link `u → v` is a choke link when it is the only link out of `u` whose far end does not
 * itself need `u`. Removing it cuts off `u` and everything `u` dominates.
 */
import { NO_BUDGET, runToEnd, runWithin } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import type { Csr } from './csr';
import type { NodeId } from './id_table';

/**
 * The two neighbor arrays choke points are read from: links as stored, and the same links turned
 * around. A `Graph` is one; so are the links a Kibana loop's walk kept (`src/walks/backChoke.ts`).
 */
export interface LinkArrays {
  readonly fwd: Csr;
  readonly rev: Csr;
}

/** "No node" among positions. */
const NO = 0xffffffff;

/** The numbering starts with room for this many nodes and doubles when it runs out. */
const FIRST_ROOM = 1024;

/**
 * Working memory, reused from crown jewel to crown jewel: each node's number in the current
 * walk, 0 if not reached, 4 bytes per node of the whole graph; and every array of one crown
 * jewel's run, with room for the most nodes a crown jewel has reached so far, 69 bytes per node
 * of room. The room doubles when a walk outgrows it, never past the graph's nodes.
 */
export class DomScratch {
  readonly number: Uint32Array;
  /** How many reached nodes every array below has room for. */
  room = 0;
  // The walk's order, each position's parent in it, and how far it is through its neighbors.
  order = new Uint32Array(0);
  parent = new Uint32Array(0);
  next = new Uint32Array(0);
  // Lengauer–Tarjan.
  semi = new Uint32Array(0);
  label = new Uint32Array(0);
  idom = new Uint32Array(0);
  ancestor = new Uint32Array(0);
  chain = new Uint32Array(0);
  bucket = new Uint32Array(0);
  waitingNext = new Uint32Array(0);
  // Subtree sizes and the dominator tree laid out in slots.
  cut = new Uint32Array(0);
  slot = new Uint32Array(0);
  nextFree = new Uint32Array(0);
  // The choke links, one column per field.
  linkFrom = new Uint32Array(0);
  linkTo = new Uint32Array(0);
  linkCut = new Uint32Array(0);
  linkEdge = new Uint32Array(0);
  linkKind = new Uint8Array(0);

  constructor(nodeCount: number) {
    this.number = new Uint32Array(nodeCount);
    this.grow(Math.min(FIRST_ROOM, nodeCount));
  }

  /** Room for `room` reached nodes in every array; the walk's three arrays keep what they hold. */
  grow(room: number): void {
    const kept = (array: Uint32Array) => {
      const larger = new Uint32Array(room);
      larger.set(array.subarray(0, Math.min(array.length, room)));
      return larger;
    };
    this.order = kept(this.order);
    this.parent = kept(this.parent);
    this.next = kept(this.next);
    for (const name of [
      'semi',
      'label',
      'idom',
      'ancestor',
      'chain',
      'bucket',
      'waitingNext',
      'cut',
      'slot',
      'nextFree',
      'linkFrom',
      'linkTo',
      'linkCut',
      'linkEdge',
    ] as const) {
      this[name] = new Uint32Array(room);
    }
    this.linkKind = new Uint8Array(room);
    this.room = room;
  }

  bytes(): number {
    return this.number.byteLength + this.room * (17 * 4 + 1);
  }
}

/** Forget the numbers of one run, touching only the nodes it reached. */
function clear(scratch: DomScratch, order: Uint32Array): void {
  const number = scratch.number;
  for (let i = 0; i < order.length; i++) number[order[i]] = 0;
}

/** The dominator tree of one flow graph, over the reached nodes only. */
export interface Dominators {
  /** Reached nodes in the order the depth-first walk numbered them; `order[0]` is the root. */
  order: Uint32Array;
  /** For the node at each position of `order`, the position of its immediate dominator. The root's is 0, itself. */
  idom: Uint32Array;
  /** Neighbor entries read: successors while numbering, predecessors while solving. */
  edgesRead: number;
}

/** The immediate dominator of every reached node but the root, as `[node, dominator]`: for tests and small graphs. */
export function dominatorPairs(d: Dominators): [NodeId, NodeId][] {
  const out: [NodeId, NodeId][] = [];
  for (let w = 1; w < d.order.length; w++) out.push([d.order[w], d.order[d.idom[w]]]);
  return out;
}

/**
 * For each position of `order`, how many reached nodes it dominates, itself included: the nodes
 * that lose every path if this one is removed. Into `into` when given, else a new array.
 */
export function subtreeSizes(d: Dominators, into?: Uint32Array): Uint32Array {
  // A dominator is always numbered before what it dominates, so one pass from the end adds
  // every subtree into its parent after the subtree is complete.
  const sizes = into ? into.subarray(0, d.order.length) : new Uint32Array(d.order.length);
  sizes.fill(1);
  for (let w = d.order.length - 1; w >= 1; w--) sizes[d.idom[w]] += sizes[w];
  return sizes;
}

/**
 * The links whose removal cuts nodes off from the crown jewel, one column per field: link `i` is
 * `from[i] → to[i]` of kind `kind[i]`, as stored, in attack direction.
 */
export interface ChokeLinks {
  length: number;
  from: Uint32Array;
  to: Uint32Array;
  kind: Uint8Array;
  /** Nodes that lose every path when the link is removed: `from` and all it dominates. */
  cut: Uint32Array;
  /** The link's place in `fwd.targets`. A choke link is one stored link, so this names it in one number. */
  edge: Uint32Array;
}

/** One crown jewel's choke points. */
export interface ChokePoints {
  dominators: Dominators;
  /** Per position of `dominators.order`, the nodes it dominates, itself included. */
  cut: Uint32Array;
  links: ChokeLinks;
}

/**
 * Immediate dominators of the flow graph rooted at `root`, where a node's successors are its
 * `succ` neighbors and its predecessors its `pred` neighbors. For a crown jewel, pass
 * `graph.rev` as `succ` and `graph.fwd` as `pred`.
 */
export function dominators(succ: Csr, pred: Csr, root: NodeId, scratch: DomScratch): Dominators {
  return runToEnd(dominatorsSteps(succ, pred, root, scratch, NO_BUDGET));
}

/** `dominators`, pausing once `budget` is spent. */
export function* dominatorsSteps(
  succ: Csr,
  pred: Csr,
  root: NodeId,
  scratch: DomScratch,
  budget: EventLoopBudget
): Steps<Dominators> {
  const found = yield* solve(succ, pred, root, scratch, budget);
  clear(scratch, found.order);
  return found;
}

/** Dominators and choke links for one crown jewel. */
export function chokePoints(
  graph: LinkArrays,
  crownJewel: NodeId,
  scratch: DomScratch
): ChokePoints {
  return runToEnd(chokePointsSteps(graph, crownJewel, scratch, NO_BUDGET));
}

/** `chokePoints`, pausing once `budget` is spent. */
export function* chokePointsSteps(
  graph: LinkArrays,
  crownJewel: NodeId,
  scratch: DomScratch,
  budget: EventLoopBudget
): Steps<ChokePoints> {
  const found = yield* solve(graph.rev, graph.fwd, crownJewel, scratch, budget);
  const cut = subtreeSizes(found, scratch.cut);
  const links = yield* chokeLinks(found, cut, graph.fwd, scratch, budget);
  clear(scratch, found.order);
  return { dominators: found, cut, links };
}

/**
 * Step 1: a depth-first walk from the root numbers each node as it is first reached. Returns the
 * nodes in that order, each one's parent position in the walk's tree, and the neighbor entries
 * read. Leaves every reached node's number in `scratch`.
 *
 * The walk keeps no stack: each position remembers how far it is through its neighbors, and a
 * node that is done hands back to its parent. How many nodes it will reach is not known, so
 * the scratch's room doubles when it runs out. Returns how many nodes it reached.
 */
function* numberNodes(
  succ: Csr,
  root: NodeId,
  scratch: DomScratch,
  budget: EventLoopBudget
): Steps<{ len: number; edgesRead: number }> {
  const { offsets, targets } = succ;
  const number = scratch.number;
  let { order, parent, next } = scratch;
  order[0] = root;
  next[0] = offsets[root];
  number[root] = 1;
  let len = 1;
  let edgesRead = 0;
  let at = 0;
  for (;;) {
    if (budget.spent()) yield;
    const node = order[at];
    const end = offsets[node + 1];
    let e = next[at];
    while (e < end && number[targets[e]] !== 0) e++;
    if (e === end) {
      edgesRead += end - offsets[node];
      if (at === 0) break;
      at = parent[at];
      continue;
    }
    next[at] = e + 1;
    const to = targets[e];
    if (len === scratch.room) {
      scratch.grow(Math.min(scratch.room * 2, number.length));
      ({ order, parent, next } = scratch);
    }
    number[to] = len + 1;
    order[len] = to;
    parent[len] = at;
    next[len] = offsets[to];
    at = len++;
  }
  return { len, edgesRead };
}

/**
 * The forest of nodes already processed: `ancestor` links a node toward its tree's root, `label`
 * is the node with the lowest semidominator seen on the way up. This is the node with the lowest
 * semidominator on `v`'s path up the forest, not counting the tree's root. It shortens the path
 * as it goes, which is what keeps the whole run near-linear. `chain` has room for every reached
 * node, so following a long path allocates nothing.
 */
function lowest(
  v: number,
  ancestor: Uint32Array,
  label: Uint32Array,
  semi: Uint32Array,
  chain: Uint32Array
): number {
  if (ancestor[v] === NO) return v;
  // Collect the path up to, but not including, the node just under the root.
  let at = v;
  let len = 0;
  while (ancestor[ancestor[at]] !== NO) {
    chain[len++] = at;
    at = ancestor[at];
  }
  // From the top down: take the better label from above, then point straight at the root.
  while (len > 0) {
    const x = chain[--len];
    const above = ancestor[x];
    if (semi[label[above]] < semi[label[x]]) label[x] = label[above];
    ancestor[x] = ancestor[above];
  }
  return label[v];
}

/** Lengauer–Tarjan over positions in `order`. Leaves the reached nodes' numbers in `scratch`. */
function* solve(
  succ: Csr,
  pred: Csr,
  root: NodeId,
  scratch: DomScratch,
  budget: EventLoopBudget
): Steps<Dominators> {
  const numbered = yield* numberNodes(succ, root, scratch, budget);
  const n = numbered.len;
  let edgesRead = numbered.edgesRead;
  const { order, parent, semi, label, idom, ancestor, chain, bucket, waitingNext } = scratch;
  const number = scratch.number;
  const { offsets, targets } = pred;
  // Each node waits in its semidominator's bucket: a linked list threaded through `waitingNext`.
  for (let i = 0; i < n; i++) {
    semi[i] = label[i] = i;
    idom[i] = 0;
    ancestor[i] = bucket[i] = waitingNext[i] = NO;
  }

  // Step 2: semidominators, from the highest number down.
  for (let w = n - 1; w >= 1; w--) {
    if (budget.spent()) yield;
    const node = order[w];
    const end = offsets[node + 1];
    edgesRead += end - offsets[node];
    for (let e = offsets[node]; e < end; e++) {
      const numberOfFrom = number[targets[e]];
      if (numberOfFrom === 0) continue;
      const low = semi[lowest(numberOfFrom - 1, ancestor, label, semi, chain)];
      if (low < semi[w]) semi[w] = low;
    }
    const s = semi[w];
    waitingNext[w] = bucket[s];
    bucket[s] = w;

    const p = parent[w];
    ancestor[w] = p;
    // Everything waiting on the parent can now be settled, or deferred to step 3.
    let v = bucket[p];
    bucket[p] = NO;
    while (v !== NO) {
      const low = lowest(v, ancestor, label, semi, chain);
      idom[v] = semi[low] < semi[v] ? low : p;
      v = waitingNext[v];
    }
  }

  // Step 3: in number order, a deferred node takes the dominator of the node that beat it.
  for (let w = 1; w < n; w++) {
    if (idom[w] !== semi[w]) idom[w] = idom[idom[w]];
  }
  return { order: order.subarray(0, n), idom: idom.subarray(0, n), edgesRead };
}

/**
 * The choke links: for each reached node, the one link out of it whose far end does not need
 * it, if there is exactly one such link.
 */
function* chokeLinks(
  found: Dominators,
  cut: Uint32Array,
  fwd: Csr,
  scratch: DomScratch,
  budget: EventLoopBudget
): Steps<ChokeLinks> {
  const { order, idom } = found;
  const n = order.length;
  const number = scratch.number;
  const { offsets, targets, kinds } = fwd;
  // Lay the dominator tree out so that each node's subtree is one run of slots:
  // `u` dominates `x` exactly when x's slot falls inside u's run.
  const { slot, nextFree } = scratch;
  slot[0] = 0;
  nextFree.fill(1, 0, n);
  for (let w = 1; w < n; w++) {
    const p = idom[w];
    slot[w] = nextFree[p];
    nextFree[p] += cut[w];
    nextFree[w] = slot[w] + 1;
  }

  // At most one per reached node but the root.
  const { linkFrom: from, linkTo: to, linkCut: cuts, linkEdge: edge, linkKind: kind } = scratch;
  let length = 0;
  for (let u = 1; u < n; u++) {
    if (budget.spent()) yield;
    const node = order[u];
    const first = slot[u];
    const past = first + cut[u];
    let ways = 0;
    let only = 0;
    for (let e = offsets[node]; e < offsets[node + 1] && ways < 2; e++) {
      const numberOfTo = number[targets[e]];
      if (numberOfTo === 0) continue;
      const at = slot[numberOfTo - 1];
      if (at >= first && at < past) continue;
      ways++;
      only = e;
    }
    if (ways !== 1) continue;
    from[length] = node;
    to[length] = targets[only];
    kind[length] = kinds[only];
    cuts[length] = cut[u];
    edge[length++] = only;
  }
  return {
    length,
    from: from.subarray(0, length),
    to: to.subarray(0, length),
    kind: kind.subarray(0, length),
    cut: cuts.subarray(0, length),
    edge: edge.subarray(0, length),
  };
}

/** Dominator buffers for one graph, made once and reused, as `@kbn/graph-algorithms`'s `dominatorBuffers`. */
export const dominatorBuffers = (graph: { nodeCount: number }): DomScratch =>
  new DomScratch(graph.nodeCount);

/**
 * The dominator tree of everything that can reach the seed, in `@kbn/graph-algorithms`'s calling
 * shape: async, giving the event loop a turn once `budget` is spent (none when left out). Node d
 * dominates node x when every path from x to the seed passes through d. The tree is returned, not
 * left in the buffers.
 */
export async function dominatorTree(
  graph: LinkArrays,
  seed: NodeId,
  buffers: DomScratch,
  budget: EventLoopBudget = NO_BUDGET
): Promise<Dominators> {
  return runWithin(dominatorsSteps(graph.rev, graph.fwd, seed, buffers, budget), budget);
}
