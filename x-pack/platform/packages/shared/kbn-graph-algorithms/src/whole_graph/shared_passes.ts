/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The whole-graph algorithms with the graph left where it is stored: risk propagation (A4),
 * clusters (A5), peer groups (A6) and components (A8), fed by reads of the graph instead of
 * neighbor arrays held in memory. A port of the PleXus Kibana loop's shared passes
 * (`coprocessor/typescript/src/loop/shared.ts` and `passes.ts`): one read of the graph a pass
 * feeds every algorithm that still needs one, so the graph is read once for the ids and then
 * max(risk passes, cluster passes) times.
 *
 * - Pass 0 reads the ids alone and meets the nodes: one node table for every algorithm.
 * - Pass 1 reads every link once and serves all four. Components are labelled as it ends, and the
 *   peer grouping runs right after it as a step that reads nothing, so what peer groups hold while
 *   reading is gone before pass 2.
 * - Passes 2..N serve risk propagation and clusters; clusters stop after the first pass that
 *   changes nothing.
 *
 * Between passes it keeps the node table and a few numbers per node, in typed arrays. Two things
 * are held per link: while a pass counts labels, one number for each end of each link (clusters),
 * and through pass 1 each node's links out, sorted (peer groups). Every rule is the in-memory
 * algorithm's, so on the same nodes in the same order both give the same values.
 *
 * Two things differ from the loop it is ported from. A link to an id that is no node is dropped
 * and counted, as the in-memory read drops it, where the loop stopped. And the peer grouping gives
 * the event loop a turn once its budget is spent.
 */
import { find } from './components';
import { NO_BUDGET, runWithin } from './event_loop_budget';
import type { EventLoopBudget } from './event_loop_budget';
import { idHash, idHashBytes } from './id_hash';
import { NodeTable } from './id_table';
import { NO_GROUP, SortedLinks, groupLinksSteps, hashSeeds, signLink } from './peer_groups';
import type { PeerRule } from './peer_groups';
import { DAMPING, riskSettled, seedRisk } from './propagation';

/** The room the node table gives each id, so that a count of the nodes sizes it for good. */
const ID_BYTES = 60;

/** The most entries a pass may hold for each node, on average: what the buffer may grow to. */
const ENTRIES_PER_NODE = 64;

/** The peer rule of the daily job (`DAILY_PEERS`). */
const PEERS: PeerRule = { hashes: 16, rows: 2, minShare: 0.5, seed: 1 };

/** One node of a pass: its id, and the far end and kind of each of its links out. */
export type LinkRow = (id: string, targets: readonly string[], kinds: readonly string[]) => void;

/**
 * Read every node once, in the same order on every call, and call `row` for each, with all its
 * links unless `idsOnly`. Resolves to the seconds spent waiting for the read.
 */
export type GraphScan = (idsOnly: boolean, row: LinkRow) => Promise<number>;

/** A pass read the nodes in another order than the first pass, or read other nodes. */
export class ScanChanged extends Error {}

/** A read of the graph held more links than the cap: the job stops, with no result. */
export class LinksPastCap extends Error {
  readonly linksRead: number;

  constructor(linksRead: number) {
    super(`${linksRead} links read, past the cap`);
    this.linksRead = linksRead;
  }
}

/** The most passes each algorithm may have. */
export interface SharedPassesParams {
  readonly riskPasses: number;
  readonly clusterPasses: number;
  /**
   * Risk propagation stops after the first pass that moves no node's risk by more than this share
   * of the largest risk. 0 when left out: every pass is run.
   */
  readonly riskTolerance?: number;
  /** The peer rule; the daily job's when left out. */
  readonly rule?: PeerRule;
}

export type SharedPassesJob = 'ids' | 'risk' | 'clusters' | 'peers' | 'components';

/** One step of the loop: a pass (one read of the graph) or the peer grouping (no read). */
export interface SharedPassesStep {
  readonly step: string;
  /** The pass, or null for a step that reads nothing. */
  readonly pass: number | null;
  readonly jobs: readonly SharedPassesJob[];
  seconds: number;
  /** Seconds of the step spent waiting for the read. */
  readonly readSeconds: number;
  /** Links the pass read; none in pass 0. */
  readonly links?: number;
  /** Clusters: the numbers held while the pass counted labels, and the labels it changed. */
  entries?: number;
  changed?: number;
  /** The peer grouping: the pairs it compared. */
  readonly compared?: number;
}

export interface SharedPassesOptions {
  /** Risk's seed of an id. By default the test's rule: one id in 100, picked by its hash. */
  readonly riskSeedOf?: (id: string) => number;
  /** The nodes expected, from a count, so the node table need not grow. */
  readonly capacity?: number;
  /** Stop, with `LinksPastCap`, once a read of the graph holds more links than this. */
  readonly maxLinks?: number;
  /** Give the event loop a turn once each slice of the peer grouping is spent. */
  readonly budget?: EventLoopBudget;
  readonly onStepStart?: (step: string) => void;
  readonly onStep?: (step: SharedPassesStep) => void | Promise<void>;
}

export interface SharedPassesResult {
  readonly nodes: NodeTable;
  readonly steps: readonly SharedPassesStep[];
  /** Reads of the links: max(1, risk passes, cluster passes read). */
  readonly linkPasses: number;
  /** Links one read of the graph holds, the dropped ones left out. */
  readonly links: number;
  /** Links to an id that is no node, in one read of the graph. */
  readonly linksDropped: number;
  /** A4: each node's risk, the passes it took, and the last pass's largest change (`Risk.lastChange`). */
  readonly risk: Float64Array;
  readonly riskPasses: number;
  readonly riskLastChange: number;
  /** A5: each node's cluster label, and the labels each pass changed. */
  readonly cluster: Uint32Array;
  readonly clusterChanges: readonly number[];
  /** A6: each node's peer group, `NO_GROUP` for a node with no link out. */
  readonly peerGroup: Uint32Array;
  /** A8: each node's component, numbered in node order, and how many there are. */
  readonly component: Uint32Array;
  readonly components: number;
  /** The most bytes held per link at once: the clusters' entries, and the peer groups' links. */
  readonly entriesBytes: number;
  readonly peerLinksBytes: number;
}

/**
 * What every node hears in one pass: `node × nodes + label`, one number for each end of each link
 * and for each node. One buffer for the whole job, grown in place while its size is not known.
 */
class Entries {
  readonly #buffer: ArrayBuffer;
  readonly #view: Float64Array;
  length = 0;

  constructor(nodes: number) {
    const most = 8 * (ENTRIES_PER_NODE * nodes + 1024);
    this.#buffer = new ArrayBuffer(8 * 1024, { maxByteLength: most });
    // No length given: the view follows the buffer as it grows.
    this.#view = new Float64Array(this.#buffer);
  }

  push2(a: number, b: number): void {
    if (this.length + 2 > this.#view.length) this.#grow(this.length + 2);
    this.#view[this.length++] = a;
    this.#view[this.length++] = b;
  }

  push(a: number): void {
    if (this.length + 1 > this.#view.length) this.#grow(this.length + 1);
    this.#view[this.length++] = a;
  }

  #grow(need: number): void {
    const most = this.#buffer.maxByteLength / 8;
    if (need > most) {
      throw new Error(`a pass holds more than ${ENTRIES_PER_NODE} entries per node`);
    }
    this.#buffer.resize(8 * Math.min(most, Math.max(need, this.#view.length * 2)));
  }

  /** Cut the buffer to what one pass holds: every later pass holds the same. */
  fit(): void {
    if (this.#buffer.byteLength !== 8 * this.length) this.#buffer.resize(8 * this.length);
  }

  /** The entries so far, sorted: by node, then by label. */
  sorted(): Float64Array {
    return new Float64Array(this.#buffer, 0, this.length).sort();
  }

  public get bytes(): number {
    return this.#buffer.byteLength;
  }
}

/**
 * For each node, the label it heard most often, the smallest on a tie. `sorted[0, count)` holds
 * `node × nodes + label` in order, with at least one entry for every node.
 */
const mostHeard = (sorted: Float64Array, count: number, nodes: number, out: Uint32Array): void => {
  let i = 0;
  for (let node = 0; node < nodes; node++) {
    const base = node * nodes;
    const end = base + nodes;
    let best = 0;
    let bestCount = 0;
    while (i < count && sorted[i] < end) {
      const key = sorted[i];
      let run = 1;
      for (i++; i < count && sorted[i] === key; i++) run++;
      // Labels come in rising order, so the first to reach a count keeps it on a tie.
      if (run > bestCount) {
        bestCount = run;
        best = key - base;
      }
    }
    if (bestCount === 0) throw new Error(`node ${node} heard no label`);
    out[node] = best;
  }
};

/** The state peer groups keep while the links are read: gone once the grouping has run. */
interface PeerReading {
  readonly nodeHash: Uint32Array;
  readonly signed: Uint32Array;
  readonly sorted: SortedLinks;
  readonly kindCode: Map<string, number>;
  readonly kindHash: number[];
}

const secondsSince = (began: number): number => (performance.now() - began) / 1000;

/** A4, A5, A6 and A8 over reads of the graph, without its links held between passes. */
export async function sharedPasses(
  scan: GraphScan,
  params: SharedPassesParams,
  options: SharedPassesOptions = {}
): Promise<SharedPassesResult> {
  const { riskPasses, clusterPasses } = params;
  for (const passes of [riskPasses, clusterPasses]) {
    if (!Number.isInteger(passes) || passes < 0) {
      throw new Error('risk and cluster passes are whole numbers, 0 or more');
    }
  }
  const rule = params.rule ?? PEERS;
  const budget = options.budget ?? NO_BUDGET;
  const maxLinks = options.maxLinks ?? Infinity;
  const steps: SharedPassesStep[] = [];
  const stepDone = async (step: SharedPassesStep): Promise<void> => {
    steps.push(step);
    await options.onStep?.(step);
  };

  // Pass 0: the ids, once, for every algorithm.
  options.onStepStart?.('pass-0');
  let began = performance.now();
  const nodes = new NodeTable(options.capacity, ID_BYTES);
  let readSeconds = await scan(true, (id) => {
    const at = nodes.size;
    if (nodes.add(id, '', false) !== at) {
      throw new ScanChanged(`the first pass read ${JSON.stringify(id)} twice`);
    }
  });
  nodes.shrinkToFit();
  const n = nodes.size;
  if (n * n >= 2 ** 53) {
    throw new Error(`${n} nodes: a node and a label no longer fit one number`);
  }
  // Each node's place in id order: the peer grouping's tie-break, and every node's first label.
  const rank = nodes.ranks();
  await stepDone({
    step: 'pass-0',
    pass: 0,
    jobs: ['ids'],
    seconds: secondsSince(began),
    readSeconds,
  });

  // What each algorithm keeps from pass to pass.
  const seeds = new Float64Array(n);
  const risk = new Float64Array(n);
  let arriving: Float64Array | undefined = riskPasses > 0 ? new Float64Array(n) : undefined;
  const riskTolerance = params.riskTolerance ?? 0;
  let riskDone = riskPasses === 0;
  let riskPassesRun = 0;
  let riskLastChange = 0;
  let label: Uint32Array = rank.slice();
  let next: Uint32Array | undefined = clusterPasses > 0 ? new Uint32Array(n) : undefined;
  let entries: Entries | undefined = clusterPasses > 0 ? new Entries(n) : undefined;
  let entriesBytes = 0;
  const clusterChanges: number[] = [];
  let clustersDone = clusterPasses === 0;
  let parent: Uint32Array | undefined;
  let peers: PeerReading | undefined;
  let peerGroup: Uint32Array | undefined;
  let peerLinksBytes = 0;
  const component = new Uint32Array(n);
  let components = 0;
  let linksInOneRead = 0;
  let linksDropped = 0;
  const signSeeds = hashSeeds(rule.seed, rule.hashes);
  // A row's far ends that are nodes, looked up once for every algorithm, and where each stood in the row.
  let places = new Uint32Array(1024);
  let kept = new Uint32Array(1024);

  let pass = 0;
  for (;;) {
    pass++;
    const first = pass === 1;
    const riskOn = !riskDone && pass <= riskPasses;
    const clustersOn = !clustersDone && pass <= clusterPasses;
    if (!first && !riskOn && !clustersOn) break;
    const jobs: SharedPassesJob[] = [
      ...(riskOn ? ['risk' as const] : []),
      ...(clustersOn ? ['clusters' as const] : []),
      ...(first ? ['peers' as const, 'components' as const] : []),
    ];
    options.onStepStart?.(`pass-${pass}`);
    began = performance.now();
    if (first) {
      // Every node's id hash: peer groups sign with it, and the default risk seeds come from it.
      const nodeHash = new Uint32Array(2 * n);
      for (let node = 0; node < n; node++) {
        nodeHash.set(idHashBytes(nodes.idBytes(node)), 2 * node);
      }
      for (let node = 0; node < n; node++) {
        seeds[node] = options.riskSeedOf
          ? options.riskSeedOf(nodes.id(node))
          : seedRisk(nodeHash[2 * node], nodeHash[2 * node + 1]);
      }
      peers = {
        nodeHash,
        signed: new Uint32Array(n * rule.hashes).fill(NO_GROUP),
        sorted: new SortedLinks(n, 2 * n),
        kindCode: new Map(),
        kindHash: [],
      };
      parent = new Uint32Array(n);
      for (let node = 0; node < n; node++) parent[node] = node;
    }
    if (riskOn) arriving?.fill(0);
    // What a node sends: its risk, which in the first pass is its seed.
    const sends = first ? seeds : risk;
    if (clustersOn && entries) entries.length = 0;
    const reading = first ? peers : undefined;
    const joining = first ? parent : undefined;
    let links = 0;
    let dropped = 0;
    let u = 0;
    const passNumber = pass;
    const labelNow = label;
    readSeconds = await scan(false, (id, targets, kinds) => {
      if (u >= n || nodes.lookup(id) !== u) {
        throw new ScanChanged(`pass ${passNumber} read ${JSON.stringify(id)} at place ${u}`);
      }
      const from = u++;
      if (targets.length > places.length) {
        places = new Uint32Array(Math.max(targets.length, 2 * places.length));
        kept = new Uint32Array(places.length);
      }
      let count = 0;
      for (let i = 0; i < targets.length; i++) {
        const at = nodes.lookup(targets[i]);
        if (at === undefined) {
          dropped++;
        } else {
          places[count] = at;
          kept[count++] = i;
        }
      }
      links += count;
      if (links > maxLinks) throw new LinksPastCap(links);
      if (riskOn && arriving) {
        const has = sends[from];
        if (has !== 0 && count > 0) {
          const share = has / count;
          for (let i = 0; i < count; i++) arriving[places[i]] += share;
        }
      }
      if (clustersOn && entries) {
        const mine = labelNow[from];
        const here = from * n;
        // The far end hears this node's label, and this node hears the far end's.
        for (let i = 0; i < count; i++) {
          entries.push2(places[i] * n + mine, here + labelNow[places[i]]);
        }
      }
      if (joining) {
        // Components: every link joins the components of its two ends; the larger first node
        // points to the smaller.
        for (let i = 0; i < count; i++) {
          const a = find(joining, from);
          const b = find(joining, places[i]);
          if (a < b) joining[b] = a;
          else if (b < a) joining[a] = b;
        }
      }
      if (reading) {
        // Peer groups: each link into the node's signature, and kept sorted.
        const base = from * rule.hashes;
        for (let i = 0; i < count; i++) {
          const kind = kinds[kept[i]];
          let code = reading.kindCode.get(kind);
          if (code === undefined) {
            code = reading.kindCode.size;
            if (code > 255) throw new Error('more than 256 kinds of link');
            reading.kindCode.set(kind, code);
            reading.kindHash.push(...idHash(kind));
          }
          const to = places[i];
          signLink(
            reading.signed,
            base,
            reading.nodeHash[2 * to],
            reading.nodeHash[2 * to + 1],
            reading.kindHash[2 * code],
            reading.kindHash[2 * code + 1],
            signSeeds
          );
          reading.sorted.push(code, to);
        }
        reading.sorted.endNode();
      }
    });
    if (u !== n) throw new ScanChanged(`pass ${pass} read ${u} nodes, the first read ${n}`);
    const done: SharedPassesStep = {
      step: `pass-${pass}`,
      pass,
      jobs,
      seconds: 0,
      readSeconds,
      links,
    };
    if (riskOn && arriving) {
      let largestChange = 0;
      let largestRisk = 0;
      for (let node = 0; node < n; node++) {
        const now = (1 - DAMPING) * seeds[node] + DAMPING * arriving[node];
        // What a node had before the first pass is its seed.
        const change = Math.abs(now - sends[node]);
        if (change > largestChange) largestChange = change;
        if (now > largestRisk) largestRisk = now;
        risk[node] = now;
      }
      riskPassesRun = pass;
      riskLastChange = largestRisk === 0 ? 0 : largestChange / largestRisk;
      // Risk is done: its reads stop, as the clusters' do once no label changes.
      if (pass === riskPasses || riskSettled(largestChange, largestRisk, riskTolerance)) {
        riskDone = true;
      }
    }
    if (clustersOn && entries && next) {
      // Every node also hears its own label once.
      for (let node = 0; node < n; node++) entries.push(node * n + label[node]);
      if (clusterChanges.length === 0) entries.fit();
      const count = entries.length;
      mostHeard(entries.sorted(), count, n, next);
      let moved = 0;
      for (let node = 0; node < n; node++) if (next[node] !== label[node]) moved++;
      [label, next] = [next, label];
      clusterChanges.push(moved);
      entriesBytes = entries.bytes;
      done.entries = count;
      done.changed = moved;
      if (moved === 0 || clusterChanges.length === clusterPasses) {
        // Clusters are done: what they held to count labels goes before the next pass.
        clustersDone = true;
        [entries, next] = [undefined, undefined];
      }
    }
    if (first && joining) {
      linksInOneRead = links;
      linksDropped = dropped;
      // A component's first node comes first in node order, so it is met before any other member.
      for (let node = 0; node < n; node++) {
        const root = find(joining, node);
        component[node] = root === node ? components++ : component[root];
      }
      parent = undefined;
    }
    if (riskDone) arriving = undefined;
    done.seconds = secondsSince(began);
    await stepDone(done);

    if (first && reading) {
      // The grouping reads nothing: a step of its own, so its time shows apart, and what peer
      // groups held while reading is gone before the next pass.
      options.onStepStart?.('peer-grouping');
      began = performance.now();
      reading.sorted.fit();
      peerLinksBytes = reading.sorted.links.byteLength + reading.sorted.ends.byteLength;
      const found = await runWithin(
        groupLinksSteps(reading.sorted, reading.signed, rule, rank, budget),
        budget
      );
      peerGroup = found.group;
      peers = undefined;
      await stepDone({
        step: 'peer-grouping',
        pass: null,
        jobs: ['peers'],
        seconds: secondsSince(began),
        readSeconds: 0,
        compared: found.compared,
      });
    }
  }
  return {
    nodes,
    steps,
    linkPasses: pass - 1,
    links: linksInOneRead,
    linksDropped,
    risk,
    riskPasses: riskPassesRun,
    riskLastChange,
    cluster: label,
    clusterChanges,
    peerGroup: peerGroup ?? new Uint32Array(n).fill(NO_GROUP),
    component,
    components,
    entriesBytes,
    peerLinksBytes,
  };
}
