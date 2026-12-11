/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Choke points for several crown jewels, added up as the Rust `dominators` step reports them
 * (`coprocessor/rust/src/steps/analysis.rs`): per crown jewel its nodes, links read, choke links
 * and their counts by nodes cut off; over all of them, the totals and the distinct choke links.
 * Shared by the co-processor's step (`src/steps/dominators.ts`) and by the Kibana loop, which
 * runs it on the links its walk kept (`src/walks/backChoke.ts`).
 */
import type { NodeId } from './id_table';
import { DomScratch, chokePoints } from './dominators';
import type { ChokeLinks, ChokePoints, LinkArrays } from './dominators';

/** How many of a crown jewel's choke links a report lists, largest cut first. */
export const TOP_LINKS = 5;

/**
 * A report counts choke links that cut off at least each of these many nodes: what sizes the
 * write of choke points, depending on which links it keeps.
 */
export const CUTS = [1, 2, 10, 100, 1_000, 10_000];

/** Add to `counts` how many of `cuts` are at least each of `CUTS`; a cut of 0 is no choke link. */
function countByCut(cuts: Uint32Array, counts: number[]): number[] {
  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i];
    for (let at = 0; at < CUTS.length && cut >= CUTS[at]; at++) counts[at]++;
  }
  return counts;
}

const noCounts = (): number[] => new Array<number>(CUTS.length).fill(0);

/** Counts by cut as `{"1": n, "2": n, ...}`. */
const byCut = (counts: readonly number[]): Record<string, number> =>
  Object.fromEntries(CUTS.map((atLeast, at) => [String(atLeast), counts[at]]));

/**
 * The places in `links` of the `most` links that cut off the most nodes, largest first; links
 * that cut off as many come in the order of the node they leave, as Rust sorts them. One pass
 * and no sort: a crown jewel can have millions of choke links.
 */
function largestLinks(links: ChokeLinks, most: number): number[] {
  const { cut, from } = links;
  const top: number[] = [];
  for (let i = 0; i < links.length; i++) {
    let at = top.length;
    while (
      at > 0 &&
      (cut[i] > cut[top[at - 1]] || (cut[i] === cut[top[at - 1]] && from[i] < from[top[at - 1]]))
    )
      at--;
    if (at === most) continue;
    top.splice(at, 0, i);
    if (top.length > most) top.pop();
  }
  return top;
}

/** What one crown jewel's choke points come to. */
export interface JewelChoke {
  /** Nodes that reach the crown jewel, itself left out. */
  nodes: number;
  edges_read: number;
  choke_links: number;
  choke_links_by_cut: Record<string, number>;
  /** Lengauer–Tarjan and the choke links alone, without the counting around them. */
  ms: number;
  /** The `TOP_LINKS` largest, as node numbers and a kind byte. */
  top: { from: NodeId; to: NodeId; kind: number; cut: number }[];
}

export interface ChokeTotals {
  crown_jewels: number;
  nodes_reached: number;
  edges_read: number;
  choke_links: number;
  choke_points_s: number;
  /** Once per crown jewel a link is a choke link for. */
  choke_links_by_cut: Record<string, number>;
  /** Once per link, at the most nodes it cuts off for any crown jewel. */
  distinct_choke_links_by_cut: Record<string, number>;
  distinct_map_bytes: number;
}

/** One crown jewel after another over the same links, with what they add up to. */
export class ChokeRun {
  #scratch: DomScratch | undefined;
  readonly #graph: LinkArrays;
  /**
   * For every stored link, the most nodes it cuts off as a choke link of any crown jewel; 0 if it
   * is none. Rust keeps a hash map of the links; a choke link is one stored link, so a number per
   * link does the same in one typed array, outside the V8 heap.
   */
  readonly #largest: Uint32Array;
  readonly #byCut = noCounts();
  #jewels = 0;
  #nodes = 0;
  #edgesRead = 0;
  #links = 0;
  #ms = 0;

  constructor(graph: LinkArrays) {
    this.#graph = graph;
    this.#largest = new Uint32Array(graph.fwd.edgeCount);
  }

  /** The algorithm's scratch, made the first time `jewel` needs it: a run that only `record`s choke points found elsewhere holds none. */
  public get scratch(): DomScratch {
    this.#scratch ??= new DomScratch(this.#graph.fwd.nodeCount);
    return this.#scratch;
  }

  /**
   * Choke points for one crown jewel, counted in. `found` is the algorithm's own arrays, for a
   * caller that reads memory while they are still held; drop it before the next crown jewel.
   */
  jewel(crownJewel: NodeId): { row: JewelChoke; found: ChokePoints } {
    const began = performance.now();
    const found = chokePoints(this.#graph, crownJewel, this.scratch);
    const ms = performance.now() - began;
    return { row: this.record(found, ms), found };
  }

  /**
   * Count in one crown jewel's choke points, found by whoever ran the algorithm over the same links
   * in `ms` milliseconds: the fixes' first round, for the daily job (SPEC.md, L18).
   */
  record(found: ChokePoints, ms: number): JewelChoke {
    const { links } = found;
    const largest = this.#largest;
    for (let i = 0; i < links.length; i++) {
      if (links.cut[i] > largest[links.edge[i]]) largest[links.edge[i]] = links.cut[i];
    }
    const counts = countByCut(links.cut, noCounts());
    counts.forEach((n, at) => (this.#byCut[at] += n));
    const row: JewelChoke = {
      nodes: found.dominators.order.length - 1,
      edges_read: found.dominators.edgesRead,
      choke_links: links.length,
      choke_links_by_cut: byCut(counts),
      ms,
      top: largestLinks(links, TOP_LINKS).map((i) => ({
        from: links.from[i],
        to: links.to[i],
        kind: links.kind[i],
        cut: links.cut[i],
      })),
    };
    this.#jewels++;
    this.#nodes += row.nodes;
    this.#edgesRead += row.edges_read;
    this.#links += row.choke_links;
    this.#ms += ms;
    return row;
  }

  totals(): ChokeTotals {
    return {
      crown_jewels: this.#jewels,
      nodes_reached: this.#nodes,
      edges_read: this.#edgesRead,
      choke_links: this.#links,
      choke_points_s: this.#ms / 1000,
      choke_links_by_cut: byCut(this.#byCut),
      distinct_choke_links_by_cut: byCut(countByCut(this.#largest, noCounts())),
      distinct_map_bytes: this.#largest.byteLength,
    };
  }
}
