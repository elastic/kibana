/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Whole-graph jobs that read every link on every pass and keep a value on every node between
 * passes: risk propagation and clusters, on the graph held in memory. As
 * `coprocessor/rust/src/algo/propagate.rs` (Rust SPEC.md, decisions 25 and 26), rule for rule; the
 * Kibana loop runs the same rules with the graph left in Elasticsearch (`src/loop/passes.ts`).
 */
import type { Csr } from './csr';
import { NO_BUDGET, runToEnd } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';
import { idHashBytes } from './id_hash';
import type { NodeTable } from './id_table';

/** How much of a node's risk comes over its links. */
export const DAMPING = 0.85;

/** One node in 100 is a seed, with a risk of 1 to 100 (decision 25). The hash is 64 bits, in two halves. */
export function seedRisk(hi: number, lo: number): number {
  // The hash modulo 10,000 holds both digits pairs: 2^32 is 7,296 modulo 10,000.
  const low4 = ((hi % 10_000) * 7_296 + (lo % 10_000)) % 10_000;
  return low4 % 100 === 0 ? 1 + Math.floor(low4 / 100) : 0;
}

const MASK = (1n << 64n) - 1n;

/** The sum over nodes of the id's hash times the label plus one, modulo 2^64: the co-processor's digest. */
export function labelDigest(nodes: NodeTable, label: Uint32Array): string {
  let total = 0n;
  for (let n = 0; n < nodes.size; n++) {
    const [hi, lo] = idHashBytes(nodes.idBytes(n));
    total = (total + ((BigInt(hi) << 32n) | BigInt(lo)) * BigInt(label[n] + 1)) & MASK;
  }
  return total.toString(16).padStart(16, '0');
}

/** How many clusters, the largest, and those of one node. */
export function clusterSizes(label: Uint32Array): {
  clusters: number;
  largest: number;
  single: number;
} {
  const sizes = new Uint32Array(label.length);
  for (const l of label) sizes[l]++;
  const out = { clusters: 0, largest: 0, single: 0 };
  for (const size of sizes) {
    if (size === 0) continue;
    out.clusters++;
    if (size > out.largest) out.largest = size;
    if (size === 1) out.single++;
  }
  return out;
}

/** What risk propagation leaves. */
export interface Risk {
  /** Each node's risk after the last pass. */
  risk: Float64Array;
  /** Neighbor entries read, over all passes. */
  linksRead: number;
  /** One entry per pass run: fewer than asked when the risk settled first. */
  passMs: number[];
  /** The last pass's largest change of any node's risk, as a share of the largest risk. */
  lastChange: number;
}

/**
 * Whether risk has settled: the last pass moved no node's risk by more than `tolerance` of the
 * largest risk. A tolerance of 0 never settles, so every pass asked for is run.
 */
export const riskSettled = (
  largestChange: number,
  largestRisk: number,
  tolerance: number
): boolean => tolerance > 0 && largestChange <= tolerance * largestRisk;

/**
 * `passes` passes of `risk'(v) = (1 - DAMPING) × seed(v) + DAMPING × Σ risk(u) / outdegree(u)`
 * over every link `u → v`, starting from the seeds. `fwd` gives each node's links out, `rev` its
 * links in. `afterPass` runs after each pass (the memory sampler). With a `tolerance` above 0 it
 * stops after the first pass that leaves the risk settled (`riskSettled`), so `passes` is the most
 * it runs.
 */
export function propagateRisk(
  fwd: Csr,
  rev: Csr,
  seeds: Float64Array,
  passes: number,
  afterPass: () => void = () => {},
  tolerance = 0
): Risk {
  return runToEnd(propagateRiskSteps(fwd, rev, seeds, passes, afterPass, NO_BUDGET, tolerance));
}

/** `propagateRisk`, pausing once `budget` is spent. A pass's time includes its pauses. */
export function* propagateRiskSteps(
  fwd: Csr,
  rev: Csr,
  seeds: Float64Array,
  passes: number,
  afterPass: () => void,
  budget: EventLoopBudget,
  tolerance = 0
): Steps<Risk> {
  const nodes = seeds.length;
  let risk = seeds.slice();
  let next = new Float64Array(nodes);
  const share = new Float64Array(nodes);
  const [out, into, from] = [fwd.offsets, rev.offsets, rev.targets];
  let linksRead = 0;
  const passMs: number[] = [];
  let lastChange = 0;
  for (let p = 0; p < passes; p++) {
    const began = performance.now();
    let largestChange = 0;
    let largestRisk = 0;
    // What each node sends over each of its links out.
    for (let node = 0; node < nodes; node++) {
      if (budget.spent()) yield;
      const links = out[node + 1] - out[node];
      share[node] = links === 0 ? 0 : risk[node] / links;
    }
    for (let node = 0; node < nodes; node++) {
      if (budget.spent()) yield;
      let arriving = 0;
      for (let i = into[node], end = into[node + 1]; i < end; i++) arriving += share[from[i]];
      const now = (1 - DAMPING) * seeds[node] + DAMPING * arriving;
      const change = Math.abs(now - risk[node]);
      if (change > largestChange) largestChange = change;
      if (now > largestRisk) largestRisk = now;
      next[node] = now;
    }
    linksRead += from.length;
    [risk, next] = [next, risk];
    lastChange = largestRisk === 0 ? 0 : largestChange / largestRisk;
    passMs.push(performance.now() - began);
    afterPass();
    if (riskSettled(largestChange, largestRisk, tolerance)) break;
  }
  return { risk, linksRead, passMs, lastChange };
}

/** What label propagation leaves. */
export interface Clusters {
  /** Each node's label after the last pass: the starting label of one node of its cluster. */
  label: Uint32Array;
  /** Labels changed in each pass. The last is 0 unless the passes ran out. */
  changed: number[];
  /** Neighbor entries read, over all passes. */
  linksRead: number;
  passMs: number[];
  /** Bytes of the buffer a node's heard labels are counted in: the most links one node has, and itself. */
  seenBytes: number;
}

/** Below this many labels a hand-written insertion sort beats a call into the typed array's own. */
const SORT_BY_HAND = 24;

/** The value that occurs most often in `labels[0, count)`, the smallest of them on a tie. Sorts that part in place. */
export function mostCommon(labels: Uint32Array, count: number): number {
  if (count <= SORT_BY_HAND) {
    for (let i = 1; i < count; i++) {
      const value = labels[i];
      let at = i - 1;
      for (; at >= 0 && labels[at] > value; at--) labels[at + 1] = labels[at];
      labels[at + 1] = value;
    }
  } else {
    labels.subarray(0, count).sort();
  }
  let best = labels[0];
  let bestCount = 0;
  for (let at = 0; at < count;) {
    const value = labels[at];
    let run = 1;
    for (at++; at < count && labels[at] === value; at++) run++;
    // Labels come in rising order, so the first to reach a count keeps it on a tie.
    if (run > bestCount) {
      bestCount = run;
      best = value;
    }
  }
  return best;
}

/**
 * Label propagation with every node moving at once: each pass, a node takes the label most common
 * among its neighbors and itself, the smallest on a tie, all read from the pass before. Stops
 * after the first pass that changes nothing, or after `maxPasses`. `start` is left as it is.
 */
export function labelPropagation(
  fwd: Csr,
  rev: Csr,
  start: Uint32Array,
  maxPasses: number,
  afterPass: () => void = () => {}
): Clusters {
  return runToEnd(labelPropagationSteps(fwd, rev, start, maxPasses, afterPass, NO_BUDGET));
}

/** `labelPropagation`, pausing once `budget` is spent. A pass's time includes its pauses. */
export function* labelPropagationSteps(
  fwd: Csr,
  rev: Csr,
  start: Uint32Array,
  maxPasses: number,
  afterPass: () => void,
  budget: EventLoopBudget
): Steps<Clusters> {
  const nodes = start.length;
  let label = start.slice();
  let next = start.slice();
  const [out, to, into, from] = [fwd.offsets, fwd.targets, rev.offsets, rev.targets];
  // One buffer for the whole job, as large as the node with the most links needs.
  let most = 1;
  for (let node = 0; node < nodes; node++)
    most = Math.max(most, 1 + out[node + 1] - out[node] + into[node + 1] - into[node]);
  const seen = new Uint32Array(most);
  const changed: number[] = [];
  const passMs: number[] = [];
  let linksRead = 0;
  for (let p = 0; p < maxPasses; p++) {
    const began = performance.now();
    let moved = 0;
    for (let node = 0; node < nodes; node++) {
      if (budget.spent()) yield;
      const mine = label[node];
      let count = 0;
      seen[count++] = mine;
      for (let i = out[node], end = out[node + 1]; i < end; i++) seen[count++] = label[to[i]];
      for (let i = into[node], end = into[node + 1]; i < end; i++) seen[count++] = label[from[i]];
      const best = count === 1 ? mine : mostCommon(seen, count);
      next[node] = best;
      if (best !== mine) moved++;
    }
    // Each link is read once at each end.
    linksRead += to.length + from.length;
    [label, next] = [next, label];
    changed.push(moved);
    passMs.push(performance.now() - began);
    afterPass();
    if (moved === 0) break;
  }
  return { label, changed, linksRead, passMs, seenBytes: seen.byteLength };
}

/**
 * Each node's risk seed by the test's rule (decision 25): one node in 100, picked by its id's hash,
 * with a risk of 1 to 100. A product passes the entities' own risk scores to `dailyJob` instead.
 */
export function hashedRiskSeeds(nodes: NodeTable): Float64Array {
  return runToEnd(hashedRiskSeedsSteps(nodes, NO_BUDGET));
}

/** `hashedRiskSeeds`, pausing once `budget` is spent: a hash per node is the slowest loop of the risk step. */
export function* hashedRiskSeedsSteps(
  nodes: NodeTable,
  budget: EventLoopBudget
): Steps<Float64Array> {
  const seeds = new Float64Array(nodes.size);
  for (let node = 0; node < nodes.size; node++) {
    if (budget.spent()) yield;
    seeds[node] = seedRisk(...idHashBytes(nodes.idBytes(node)));
  }
  return seeds;
}
