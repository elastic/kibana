/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The reach index: for every node, its `{crown jewel, hops, next}` records, 4 bytes each plus
 * 4 per node, as `coprocessor/rust/src/algo/reach.rs` (Rust SPEC.md, decisions 7 and 19).
 *
 * `next` is the position of the next hop among the node's forward neighbors, in one byte; a
 * position past the 255th goes to a side list. Built in two passes of walks, so no walk is kept.
 */
import type { Csr } from './csr';
import { NO_BUDGET, runToEnd } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import type { NodeId } from './id_table';
import type { MemoryRow } from './types';
import { WalkScratch, maxHops, reached, walkSteps } from './walk';
import type { Walk } from './walk';

/** The `next` byte of a record whose next hop sits past the 255th forward neighbor. */
const WIDE = 255;

export interface ReachRecord {
  /** Which crown jewel, as a position in `ReachIndex.crownJewels`. */
  jewel: number;
  /** Hops from the node to the crown jewel, 1 or more. */
  hops: number;
  /** The neighbor to step to next on a shortest path. */
  next: NodeId;
}

/** Pass one: how many records each node will hold. */
export class ReachCounts {
  /** Each node's count, one slot late. */
  readonly #counts: Uint32Array;
  #total = 0;
  #walks = 0;

  constructor(nodeCount: number) {
    this.#counts = new Uint32Array(nodeCount + 1);
  }

  /** Count one crown jewel's backward walk. A crown jewel gets no record for itself. */
  add(walk: Walk): void {
    if (maxHops(walk) > 255)
      throw new Error(`a walk went ${maxHops(walk)} hops; a record holds at most 255`);
    const counts = this.#counts;
    for (let at = walk.levelStarts[1]; at < walk.nodes.length; at++) counts[walk.nodes[at] + 1]++;
    this.#total += reached(walk);
    this.#walks++;
  }

  /** Offsets from the counts, and room for the records. `crownJewels` in fill order. */
  intoFiller(crownJewels: readonly NodeId[]): ReachFiller {
    if (crownJewels.length !== this.#walks) throw new Error('one walk per crown jewel');
    if (crownJewels.length > 0xffff) throw new Error('more than 65,535 crown jewels');
    if (this.#total > 0xffffffff)
      throw new Error(`${this.#total} records pass the 4.29 billion u32 offsets hold`);
    const offsets = this.#counts;
    const nodeCount = offsets.length - 1;
    for (let n = 0; n < nodeCount; n++) offsets[n + 1] += offsets[n];
    const total = this.#total;
    const index = new ReachIndex(
      [...crownJewels],
      offsets,
      new Uint16Array(total),
      new Uint8Array(total),
      new Uint8Array(total),
      new Uint32Array(0),
      new Uint32Array(0)
    );
    return new ReachFiller(index, offsets.slice(0, nodeCount));
  }
}

/** Pass two: the same walks again, each filled into its nodes' records and then dropped. */
export class ReachFiller {
  readonly #index: ReachIndex;
  readonly #nextSlot: Uint32Array;
  readonly #wide: [number, NodeId][] = [];
  #walks = 0;

  constructor(index: ReachIndex, nextSlot: Uint32Array) {
    this.#index = index;
    this.#nextSlot = nextSlot;
  }

  /** Fill in the walk of the next crown jewel; `fwd` is the forward array of the walked graph. */
  add(fwd: Csr, walk: Walk): void {
    runToEnd(this.addSteps(fwd, walk, NO_BUDGET));
  }

  /** `add`, pausing once `budget` is spent. */
  *addSteps(fwd: Csr, walk: Walk, budget: EventLoopBudget): Steps<void> {
    const index = this.#index;
    if (this.#walks >= index.crownJewels.length) throw new Error('more walks than crown jewels');
    const { offsets, jewel, hops, next } = index;
    const nextSlot = this.#nextSlot;
    for (let level = 1; level + 1 < walk.levelStarts.length; level++) {
      for (let at = walk.levelStarts[level]; at < walk.levelStarts[level + 1]; at++) {
        if (budget.spent()) yield;
        const node = walk.nodes[at];
        const parent = walk.parents[at];
        const slot = nextSlot[node]++;
        if (slot >= offsets[node + 1]) {
          throw new Error(
            `the second pass reached node ${node} more often than the first pass counted`
          );
        }
        jewel[slot] = this.#walks;
        hops[slot] = level;
        const position = neighborPosition(fwd, node, parent);
        if (position < WIDE) {
          next[slot] = position;
        } else {
          next[slot] = WIDE;
          this.#wide.push([slot, parent]);
        }
      }
    }
    this.#walks++;
  }

  /** The finished index. Fails if the second pass did not find exactly what the first counted. */
  finish(): ReachIndex {
    const index = this.#index;
    const counted = index.crownJewels.length;
    if (this.#walks !== counted)
      throw new Error(
        `the second pass walked ${this.#walks} crown jewels; the first pass counted ${counted}`
      );
    for (let n = 0; n < this.#nextSlot.length; n++) {
      if (this.#nextSlot[n] !== index.offsets[n + 1])
        throw new Error('the second pass reached fewer nodes than the first pass counted');
    }
    const wide = this.#wide.sort((a, b) => a[0] - b[0]);
    return new ReachIndex(
      index.crownJewels,
      index.offsets,
      index.jewel,
      index.hops,
      index.next,
      Uint32Array.from(wide, ([slot]) => slot),
      Uint32Array.from(wide, ([, parent]) => parent)
    );
  }
}

export class ReachIndex {
  readonly crownJewels: NodeId[];
  /** Where each node's records start; one extra entry closes the last node. */
  readonly offsets: Uint32Array;
  readonly jewel: Uint16Array;
  readonly hops: Uint8Array;
  readonly next: Uint8Array;
  /** The slots marked `WIDE`, ascending, and the next hop of each. */
  readonly wideSlots: Uint32Array;
  readonly wideNext: Uint32Array;

  constructor(
    crownJewels: NodeId[],
    offsets: Uint32Array,
    jewel: Uint16Array,
    hops: Uint8Array,
    next: Uint8Array,
    wideSlots: Uint32Array,
    wideNext: Uint32Array
  ) {
    this.crownJewels = crownJewels;
    this.offsets = offsets;
    this.jewel = jewel;
    this.hops = hops;
    this.next = next;
    this.wideSlots = wideSlots;
    this.wideNext = wideNext;
  }

  /** The index from walks already in memory: `walks[i]` walked back from `crownJewels[i]`. */
  static build(fwd: Csr, crownJewels: readonly NodeId[], walks: readonly Walk[]): ReachIndex {
    const counts = new ReachCounts(fwd.nodeCount);
    walks.forEach((w) => counts.add(w));
    const filler = counts.intoFiller(crownJewels);
    walks.forEach((w) => filler.add(fwd, w));
    return filler.finish();
  }

  /**
   * The index of a backward walk from each crown jewel, walked twice with one scratch and no walk
   * kept: once to count each node's records, once to fill them in (Rust SPEC.md, decision 19).
   */
  static walkBack(
    graph: { fwd: Csr; rev: Csr; rank: Uint32Array },
    crownJewels: readonly NodeId[],
    afterWalk: () => void = () => {}
  ): ReachIndex {
    return runToEnd(ReachIndex.walkBackSteps(graph, crownJewels, afterWalk, NO_BUDGET));
  }

  /** `walkBack`, pausing once `budget` is spent. */
  static *walkBackSteps(
    graph: { fwd: Csr; rev: Csr; rank: Uint32Array },
    crownJewels: readonly NodeId[],
    afterWalk: () => void,
    budget: EventLoopBudget
  ): Steps<ReachIndex> {
    const scratch = new WalkScratch(graph.fwd.nodeCount);
    const counts = new ReachCounts(graph.fwd.nodeCount);
    for (const jewel of crownJewels) {
      counts.add(yield* walkSteps(graph.rev, [jewel], graph.rank, scratch, budget));
      afterWalk();
    }
    const filler = counts.intoFiller(crownJewels);
    for (const jewel of crownJewels) {
      yield* filler.addSteps(
        graph.fwd,
        yield* walkSteps(graph.rev, [jewel], graph.rank, scratch, budget),
        budget
      );
      afterWalk();
    }
    return filler.finish();
  }

  public get recordCount(): number {
    return this.next.length;
  }

  recordCountOf(node: NodeId): number {
    return this.offsets[node + 1] - this.offsets[node];
  }

  /** The next hop of the record in `slot`, which belongs to `node`. */
  nextOf(fwd: Csr, node: NodeId, slot: number): NodeId {
    const position = this.next[slot];
    if (position !== WIDE) return fwd.targets[fwd.offsets[node] + position];
    return this.wideNext[lowerBound(this.wideSlots, slot)];
  }

  /** A node's records, ordered by crown jewel position. */
  records(fwd: Csr, node: NodeId): ReachRecord[] {
    const out: ReachRecord[] = [];
    for (let slot = this.offsets[node]; slot < this.offsets[node + 1]; slot++) {
      out.push({
        jewel: this.jewel[slot],
        hops: this.hops[slot],
        next: this.nextOf(fwd, node, slot),
      });
    }
    return out;
  }

  /** A node's record for one crown jewel, if it reaches it. */
  get(fwd: Csr, node: NodeId, jewel: number): ReachRecord | undefined {
    const [start, end] = [this.offsets[node], this.offsets[node + 1]];
    const slot = start + lowerBound(this.jewel.subarray(start, end), jewel);
    if (slot >= end || this.jewel[slot] !== jewel) return undefined;
    return { jewel, hops: this.hops[slot], next: this.nextOf(fwd, node, slot) };
  }

  /** The stored shortest path from `node` to a crown jewel, both ends included. */
  path(fwd: Csr, node: NodeId, jewel: number): NodeId[] | undefined {
    const target = this.crownJewels[jewel];
    if (target === undefined) return undefined;
    const path = [node];
    for (let at = node; at !== target;) {
      const record = this.get(fwd, at, jewel);
      if (record === undefined) return undefined;
      at = record.next;
      path.push(at);
      if (path.length > 256)
        throw new Error(`next hops from ${node} to crown jewel ${jewel} never arrive`);
    }
    return path;
  }

  /** Nodes that reach at least one crown jewel. */
  nodesWithRecords(): number {
    let count = 0;
    for (let n = 0; n + 1 < this.offsets.length; n++)
      if (this.offsets[n + 1] > this.offsets[n]) count++;
    return count;
  }

  memory(): MemoryRow[] {
    return [
      { name: 'reach.offsets', bytes: this.offsets.byteLength },
      { name: 'reach.jewel', bytes: this.jewel.byteLength },
      { name: 'reach.hops', bytes: this.hops.byteLength },
      { name: 'reach.next', bytes: this.next.byteLength },
      { name: 'reach.next_wide', bytes: this.wideSlots.byteLength + this.wideNext.byteLength },
    ];
  }
}

/** The first position in an ascending array whose value is not below `value`. */
function lowerBound(sorted: ArrayLike<number>, value: number): number {
  let [lo, hi] = [0, sorted.length];
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Where `neighbor` sits among `node`'s forward neighbors; the first place, if there are two. */
function neighborPosition(fwd: Csr, node: NodeId, neighbor: NodeId): number {
  const [start, end] = [fwd.offsets[node], fwd.offsets[node + 1]];
  for (let e = start; e < end; e++) if (fwd.targets[e] === neighbor) return e - start;
  throw new Error('a next hop is one of the node’s forward neighbors');
}
