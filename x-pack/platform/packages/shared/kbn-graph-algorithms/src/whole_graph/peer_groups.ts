/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Peer groups by similarity: nodes whose links out mostly go to the same places, by the same
 * kinds of link. As `coprocessor/rust/src/algo/peers.rs` (Rust SPEC.md, decision 28), rule for
 * rule and bit for bit, so both leave the same groups.
 *
 * Two things differ in how it is done, not in what it finds (SPEC.md, K14). Rust's 64-bit numbers
 * are two 32-bit halves here, multiplied by hand, since BigInt is far too slow for half a billion
 * hashes. And a band's buckets come from a table keyed by the band's numbers, not from a sort:
 * a node is only ever compared with its bucket's lead, so the order inside a bucket is not needed.
 */
import { NO_BUDGET, runToEnd } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import type { Csr } from './csr';
import { idHash, idHashBytes } from './id_hash';
import { SplitMix64 } from './rng';

/** The group of a node with no link out: it has no access to compare. */
export const NO_GROUP = 0xffffffff;

/** How signatures are built and compared. */
export interface PeerRule {
  /** Hash functions, so numbers per signature. */
  hashes: number;
  /** Numbers per band; a signature has `hashes / rows` bands. */
  rows: number;
  /** A node joins a group when it shares at least this share of links with the group's first node, counted exactly. */
  minShare: number;
  /** Seeds the hash functions. */
  seed: number;
}

// The 64-bit result of the last `mulInto` or `mixInto`, as two unsigned halves.
let H = 0;
let L = 0;

/** The low 64 bits of a × b, each given as a high and a low half. */
function mulInto(ah: number, al: number, bh: number, bl: number): void {
  const a0 = al & 0xffff;
  const a1 = al >>> 16;
  const b0 = bl & 0xffff;
  const b1 = bl >>> 16;
  const p00 = a0 * b0;
  // Under 2^34, so exact as a double.
  const mid = a0 * b1 + a1 * b0 + (p00 >>> 16);
  L = (((mid & 0xffff) << 16) | (p00 & 0xffff)) >>> 0;
  H = (a1 * b1 + Math.floor(mid / 65536) + Math.imul(ah, bl) + Math.imul(al, bh)) >>> 0;
}

/** SplitMix64's last step, into `H` and `L`. */
function mixInto(hi: number, lo: number): void {
  let l = lo ^ ((hi << 2) | (lo >>> 30));
  let h = hi ^ (hi >>> 30);
  mulInto(h, l, 0xbf58476d, 0x1ce4e5b9);
  l = L ^ ((H << 5) | (L >>> 27));
  h = H ^ (H >>> 27);
  mulInto(h, l, 0x94d049bb, 0x133111eb);
  l = L ^ ((H << 1) | (L >>> 31));
  H = (H ^ (H >>> 31)) >>> 0;
  L = l >>> 0;
}

/** SplitMix64's last step: a well-spread 64-bit number from any 64-bit number, as `[high, low]`. */
export function mix(hi: number, lo: number): [number, number] {
  mixInto(hi, lo);
  return [H, L];
}

/** One seed per hash function, as high and low halves one after another: the first `hashes` numbers of SplitMix64 from `seed`. */
export function hashSeeds(seed: number, hashes: number): Uint32Array {
  const rng = new SplitMix64(seed);
  const out = new Uint32Array(2 * hashes);
  for (let i = 0; i < hashes; i++) {
    const next = rng.nextU64();
    out[2 * i] = Number(next >> 32n);
    out[2 * i + 1] = Number(next & 0xffffffffn);
  }
  return out;
}

/**
 * Take one link out into a signature: `out[base + i]` becomes the smaller of itself and what hash
 * function `i` gives the link. The link is the hash of where it goes (`th`, `tl`) and of its kind
 * (`kh`, `kl`).
 */
export function signLink(
  out: Uint32Array,
  base: number,
  th: number,
  tl: number,
  kh: number,
  kl: number,
  seeds: Uint32Array
): void {
  // The kind's hash turned by 32 bits: its halves swapped.
  mixInto(th ^ kl, tl ^ kh);
  const eh = H;
  const el = L;
  for (let s = 0, k = seeds.length / 2; s < k; s++) {
    mixInto(eh ^ seeds[2 * s], el ^ seeds[2 * s + 1]);
    if (H < out[base + s]) out[base + s] = H;
  }
}

/**
 * Every node's signature, one number per hash function, one after another: number `i` is the
 * smallest value hash function `i` gives any of the node's links out. A link is the hash of where
 * it goes and of its kind; `nodeHash`, `kindHash` and `seeds` hold a high and a low half each.
 * A node with no link out keeps the largest number throughout.
 */
export function signatures(
  fwd: Csr,
  nodeHash: Uint32Array,
  kindHash: Uint32Array,
  seeds: Uint32Array
): Uint32Array {
  return runToEnd(signaturesSteps(fwd, nodeHash, kindHash, seeds, NO_BUDGET));
}

/** `signatures`, pausing once `budget` is spent. */
export function* signaturesSteps(
  fwd: Csr,
  nodeHash: Uint32Array,
  kindHash: Uint32Array,
  seeds: Uint32Array,
  budget: EventLoopBudget
): Steps<Uint32Array> {
  const k = seeds.length / 2;
  const nodes = fwd.nodeCount;
  const out = new Uint32Array(nodes * k).fill(NO_GROUP);
  const { offsets, targets, kinds } = fwd;
  for (let node = 0; node < nodes; node++) {
    if (budget.spent()) yield;
    const base = node * k;
    for (let i = offsets[node], end = offsets[node + 1]; i < end; i++) {
      const to = 2 * targets[i];
      const kind = 2 * kinds[i];
      signLink(
        out,
        base,
        nodeHash[to],
        nodeHash[to + 1],
        kindHash[kind],
        kindHash[kind + 1],
        seeds
      );
    }
  }
  return out;
}

/** A link as one number: its kind above where it goes. Whole numbers under 2^40, exact as doubles. */
const linkOf = (kind: number, to: number) => kind * 4294967296 + to;

/** Sort `links[from, to)` and drop repeats; returns the end of what is left. */
function sortDistinct(links: Float64Array, from: number, to: number): number {
  if (to - from <= 24) {
    for (let i = from + 1; i < to; i++) {
      const value = links[i];
      let at = i - 1;
      for (; at >= from && links[at] > value; at--) links[at + 1] = links[at];
      links[at + 1] = value;
    }
  } else {
    links.subarray(from, to).sort();
  }
  let end = from;
  for (let i = from; i < to; i++)
    if (end === from || links[i] !== links[end - 1]) links[end++] = links[i];
  return end;
}

/**
 * Each node's links out, each once and in order: node `n` has `links[ends[n], ends[n + 1])`. Built
 * from the neighbor arrays, or node by node in the nodes' order as a read hands them over (the
 * Kibana loop, which keeps no neighbor arrays): `push` a node's links, then `endNode`.
 */
export class SortedLinks {
  links: Float64Array;
  readonly ends: Uint32Array;
  #at = 0;
  #node = 0;

  /** Room for `nodes` nodes and, to start with, `links` links; it grows. */
  constructor(nodes: number, links: number) {
    this.links = new Float64Array(Math.max(links, 16));
    this.ends = new Uint32Array(nodes + 1);
  }

  static fromCsr(fwd: Csr): SortedLinks {
    return runToEnd(SortedLinks.fromCsrSteps(fwd, NO_BUDGET));
  }

  /** `fromCsr`, pausing once `budget` is spent. */
  static *fromCsrSteps(fwd: Csr, budget: EventLoopBudget): Steps<SortedLinks> {
    const { offsets, targets, kinds } = fwd;
    const sorted = new SortedLinks(fwd.nodeCount, fwd.edgeCount);
    for (let node = 0; node < fwd.nodeCount; node++) {
      if (budget.spent()) yield;
      for (let i = offsets[node], end = offsets[node + 1]; i < end; i++)
        sorted.push(kinds[i], targets[i]);
      sorted.endNode();
    }
    return sorted;
  }

  /** One link of the node being built: its kind's number and the node it goes to. */
  push(kind: number, to: number): void {
    if (this.#at === this.links.length) {
      const grown = new Float64Array(2 * this.links.length);
      grown.set(this.links);
      this.links = grown;
    }
    this.links[this.#at++] = linkOf(kind, to);
  }

  /** Close the node being built: its links are sorted and each kept once. */
  endNode(): void {
    this.#at = sortDistinct(this.links, this.ends[this.#node], this.#at);
    this.ends[++this.#node] = this.#at;
  }

  /** Nodes closed so far. */
  public get nodeCount(): number {
    return this.#node;
  }

  /** Links kept so far. */
  public get linkCount(): number {
    return this.#at;
  }

  /** Give back the room no link took. */
  fit(): void {
    if (this.links.length > this.#at) this.links = this.links.slice(0, this.#at);
  }

  /** The links two nodes share over the links either has. */
  share(a: number, b: number): number {
    const { links, ends } = this;
    let i = ends[a];
    let j = ends[b];
    const [endA, endB] = [ends[a + 1], ends[b + 1]];
    const all = endA - i + endB - j;
    let shared = 0;
    while (i < endA && j < endB) {
      const [x, y] = [links[i], links[j]];
      if (x === y) {
        shared++;
        i++;
        j++;
      } else if (x < y) i++;
      else j++;
    }
    return shared / Math.max(all - shared, 1);
  }

  same(a: number, b: number): boolean {
    const { links, ends } = this;
    const count = ends[a + 1] - ends[a];
    if (count !== ends[b + 1] - ends[b]) return false;
    for (let i = 0; i < count; i++) if (links[ends[a] + i] !== links[ends[b] + i]) return false;
    return true;
  }

  public get bytes(): number {
    return this.links.byteLength + this.ends.byteLength;
  }
}

/** The links two nodes share over the links either has, counted exactly; a link is its kind and where it goes. */
export function overlap(fwd: Csr, a: number, b: number): number {
  const links = (node: number) => {
    const out = new Set<number>();
    for (let i = fwd.offsets[node], end = fwd.offsets[node + 1]; i < end; i++)
      out.add(linkOf(fwd.kinds[i], fwd.targets[i]));
    return out;
  };
  const [x, y] = [links(a), links(b)];
  let shared = 0;
  for (const link of x) if (y.has(link)) shared++;
  return shared / Math.max(x.size + y.size - shared, 1);
}

/** For each 64-bit key offered, the node of smallest rank that offered it. Open addressing, sized once. */
class Leads {
  readonly #hi: Uint32Array;
  readonly #lo: Uint32Array;
  readonly #node: Uint32Array;
  readonly #mask: number;

  constructor(most: number) {
    let slots = 16;
    while (slots < 2 * most) slots *= 2;
    this.#hi = new Uint32Array(slots);
    this.#lo = new Uint32Array(slots);
    this.#node = new Uint32Array(slots);
    this.#mask = slots - 1;
    this.clear();
  }

  clear(): void {
    this.#node.fill(NO_GROUP);
  }

  offer(hi: number, lo: number, node: number, rank: Uint32Array): void {
    let at = (hi ^ lo) & this.#mask;
    for (; ; at = (at + 1) & this.#mask) {
      const held = this.#node[at];
      if (held === NO_GROUP) {
        this.#hi[at] = hi;
        this.#lo[at] = lo;
        this.#node[at] = node;
        return;
      }
      if (this.#hi[at] === hi && this.#lo[at] === lo) {
        if (rank[node] < rank[held]) this.#node[at] = node;
        return;
      }
    }
  }

  /** The node holding the key, or `NO_GROUP`. */
  of(hi: number, lo: number): number {
    let at = (hi ^ lo) & this.#mask;
    for (; ; at = (at + 1) & this.#mask) {
      const held = this.#node[at];
      if (held === NO_GROUP || (this.#hi[at] === hi && this.#lo[at] === lo)) return held;
    }
  }

  public get bytes(): number {
    return this.#hi.byteLength + this.#lo.byteLength + this.#node.byteLength;
  }
}

/** What the grouping leaves. */
export interface Peers {
  /** Each node's group: the `rank` of the group's first node, or `NO_GROUP`. */
  group: Uint32Array;
  /** Nodes with exactly the links of a node of smaller rank; they take that node's group. */
  twins: number;
  /** Pairs of nodes whose links were compared, over both rounds and all bands. */
  compared: number;
  /** Nodes that joined another node's group, twins included. */
  joined: number;
  /** One entry per band and round. */
  bandMs: number[];
  /** Bytes the grouping held beside the graph and the signatures. */
  workingBytes: number;
  /** `workingBytes` structure by structure, named `peer-groups.<buffer>`. */
  working: { name: string; bytes: number }[];
}

/**
 * Group nodes by their links out. Nodes with exactly the same links are folded into the one of
 * smallest rank first. Then, for each band, the nodes whose `rows` numbers of that band are all
 * equal fall in one bucket, and each is compared, link by link, with one node of the bucket. Round
 * one compares with the bucket's node of smallest rank; a node like none of those is a first node.
 * Round two compares every other node with the bucket's first node of smallest rank, and the node
 * joins the smallest one it is like. So a node is compared at most twice per band, and every
 * member of a group is like its first node.
 */
export function groupByBands(
  fwd: Csr,
  signed: Uint32Array,
  rule: PeerRule,
  rank: Uint32Array
): Peers {
  return runToEnd(groupByBandsSteps(fwd, signed, rule, rank, NO_BUDGET));
}

/** `groupByBands`, pausing once `budget` is spent. */
export function* groupByBandsSteps(
  fwd: Csr,
  signed: Uint32Array,
  rule: PeerRule,
  rank: Uint32Array,
  budget: EventLoopBudget
): Steps<Peers> {
  return yield* groupLinksSteps(
    yield* SortedLinks.fromCsrSteps(fwd, budget),
    signed,
    rule,
    rank,
    budget
  );
}

/** `groupByBands` on links already sorted, for a caller that keeps no neighbor arrays. */
export function groupLinks(
  sorted: SortedLinks,
  signed: Uint32Array,
  rule: PeerRule,
  rank: Uint32Array
): Peers {
  return runToEnd(groupLinksSteps(sorted, signed, rule, rank, NO_BUDGET));
}

/**
 * `groupLinks`, pausing once `budget` is spent. A pause falls between two nodes, where the shared
 * hash state (`H`, `L`) is set afresh before its next use. A band's time includes its pauses.
 */
export function* groupLinksSteps(
  sorted: SortedLinks,
  signed: Uint32Array,
  rule: PeerRule,
  rank: Uint32Array,
  budget: EventLoopBudget
): Steps<Peers> {
  const nodes = sorted.nodeCount;
  const { hashes: k, rows } = rule;
  if (!(rows >= 1) || k % rows !== 0) throw new Error('the hashes split into whole bands');
  if (signed.length !== nodes * k) throw new Error('one signature per node');
  if (rank.length !== nodes) throw new Error('one rank per node');
  const { links, ends } = sorted;
  let withLinks = 0;
  for (let node = 0; node < nodes; node++) if (ends[node + 1] > ends[node]) withLinks++;
  const leadOf = new Leads(withLinks);
  const keyHi = new Uint32Array(nodes);
  const keyLo = new Uint32Array(nodes);

  // Twins: the node of smallest rank with exactly these links stands for the rest.
  for (let node = 0; node < nodes; node++) {
    if (budget.spent()) yield;
    if (ends[node + 1] === ends[node]) continue;
    H = 0;
    L = 0;
    for (let i = ends[node], end = ends[node + 1]; i < end; i++) {
      const link = links[i];
      mixInto(H ^ Math.floor(link / 4294967296), L ^ (link >>> 0));
    }
    keyHi[node] = H;
    keyLo[node] = L;
    leadOf.offer(H, L, node, rank);
  }
  const twinOf = new Uint32Array(nodes);
  let distinctCount = 0;
  for (let node = 0; node < nodes; node++) {
    if (budget.spent()) yield;
    twinOf[node] = node;
    if (ends[node + 1] === ends[node]) continue;
    const first = leadOf.of(keyHi[node], keyLo[node]);
    // Equal keys from different links are one in 2^64; such a node simply stays its own.
    if (first !== node && sorted.same(first, node)) twinOf[node] = first;
    else distinctCount++;
  }
  const distinct = new Uint32Array(distinctCount);
  for (let node = 0, at = 0; node < nodes; node++)
    if (ends[node + 1] > ends[node] && twinOf[node] === node) distinct[at++] = node;

  let compared = 0;
  const bandMs: number[] = [];
  /** Each distinct node's choice: the smallest rank among the bucket leads it is like, or its own. With `leads`, only those nodes lead a bucket and they keep their own rank. */
  const round = function* (leads: Uint8Array | undefined): Steps<Uint32Array> {
    const choice = rank.slice();
    for (let band = 0; band < k / rows; band++) {
      const began = performance.now();
      leadOf.clear();
      for (let d = 0; d < distinct.length; d++) {
        if (budget.spent()) yield;
        const node = distinct[d];
        const from = node * k + band * rows;
        H = 0;
        L = band;
        for (let r = 0; r < rows; r++) mixInto(H, L ^ signed[from + r]);
        keyHi[node] = H;
        keyLo[node] = L;
        if (leads === undefined || leads[node] === 1) leadOf.offer(H, L, node, rank);
      }
      for (let d = 0; d < distinct.length; d++) {
        if (budget.spent()) yield;
        const node = distinct[d];
        if (leads !== undefined && leads[node] === 1) continue;
        const lead = leadOf.of(keyHi[node], keyLo[node]);
        // Only nodes after the lead in rank order are compared with it.
        if (lead === NO_GROUP || lead === node || rank[node] < rank[lead]) continue;
        compared++;
        if (sorted.share(node, lead) >= rule.minShare && rank[lead] < choice[node])
          choice[node] = rank[lead];
      }
      bandMs.push(performance.now() - began);
    }
    return choice;
  };
  const alone = yield* round(undefined);
  const leads = new Uint8Array(nodes);
  for (let node = 0; node < nodes; node++) leads[node] = alone[node] === rank[node] ? 1 : 0;
  const choice = yield* round(leads);
  const group = new Uint32Array(nodes);
  let joined = 0;
  for (let node = 0; node < nodes; node++) {
    group[node] = ends[node + 1] === ends[node] ? NO_GROUP : choice[twinOf[node]];
    if (group[node] !== NO_GROUP && group[node] !== rank[node]) joined++;
  }
  // The sorted links, the table, a key per node, the twins, the distinct nodes, the leads, and the two rounds' choices.
  const working = [
    { name: 'peer-groups.sorted_links', bytes: sorted.bytes },
    { name: 'peer-groups.lead_table', bytes: leadOf.bytes },
    { name: 'peer-groups.band_keys', bytes: keyHi.byteLength + keyLo.byteLength },
    { name: 'peer-groups.twins', bytes: twinOf.byteLength + distinct.byteLength },
    { name: 'peer-groups.leads', bytes: leads.byteLength },
    { name: 'peer-groups.choices', bytes: 2 * choice.byteLength },
  ];
  const workingBytes = working.reduce((sum, row) => sum + row.bytes, 0);
  return {
    group,
    twins: withLinks - distinctCount,
    compared,
    joined,
    bandMs,
    workingBytes,
    working,
  };
}

/** What `peerGroups` leaves: the grouping, and the hashes and signatures it was built from. */
export interface PeerGroups extends Peers {
  /** Each node's id hash, two halves per node. */
  nodeHash: Uint32Array;
  /** `rule.hashes` numbers per node. */
  signatures: Uint32Array;
}

/**
 * Peer groups of every node with a link out (A6): each node's id and each kind hashed, the
 * signatures, then the grouping by bands. Groups are named by the rank of their first node.
 */
export function peerGroups(graph: PeerGraph, rule: PeerRule): PeerGroups {
  return runToEnd(peerGroupsSteps(graph, rule, NO_BUDGET));
}

interface PeerGraph {
  fwd: Csr;
  rank: Uint32Array;
  kinds: readonly string[];
  nodes: { idBytes(node: number): Uint8Array };
}

/** `peerGroups`, pausing once `budget` is spent. */
export function* peerGroupsSteps(
  graph: PeerGraph,
  rule: PeerRule,
  budget: EventLoopBudget
): Steps<PeerGroups> {
  const nodes = graph.fwd.nodeCount;
  const nodeHash = new Uint32Array(2 * nodes);
  for (let node = 0; node < nodes; node++) {
    if (budget.spent()) yield;
    nodeHash.set(idHashBytes(graph.nodes.idBytes(node)), 2 * node);
  }
  const kindHash = new Uint32Array(2 * graph.kinds.length);
  graph.kinds.forEach((kind, k) => kindHash.set(idHash(kind), 2 * k));
  const signed = yield* signaturesSteps(
    graph.fwd,
    nodeHash,
    kindHash,
    hashSeeds(rule.seed, rule.hashes),
    budget
  );
  return {
    ...(yield* groupByBandsSteps(graph.fwd, signed, rule, graph.rank, budget)),
    nodeHash,
    signatures: signed,
  };
}
