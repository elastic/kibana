/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The graph in memory, laid out as `@kbn/graph-algorithms` lays it out (elastic/kibana#308545,
 * `graph.ts`): string ids as dense numbers in a packed table, and every edge twice, as compressed
 * sparse rows out of and into each node, with a kind byte per edge. `GraphLayout` is that package's
 * `Graph` field for field; the arrays here are unsigned, as Rust's are (Rust SPEC.md, decision 3).
 *
 * The rows are built by counting sort: count each node's edges, turn the counts into offsets, then
 * drop every edge into its slot. One thread, so the two directions are built one after the other.
 */
import type { MemoryRow } from './types';
import { Csr } from './csr';
import { EdgeList } from './edge_list';
import { NodeTable } from './id_table';

export type Direction = 'forward' | 'reverse';

/** `@kbn/graph-algorithms`'s `Graph`. */
export interface GraphLayout {
  readonly nameOf: (v: number) => string;
  /** The dense number of a string id, if the graph has it. */
  readonly idOf: (id: string) => number | undefined;
  /** Edge kinds, by the kind number stored per edge. */
  readonly kinds: readonly string[];
  readonly nodeCount: number;
  readonly edgeCount: number;
  /** Edges into each node: `inSources` holds where each one comes from. */
  readonly inOffsets: Uint32Array;
  readonly inSources: Uint32Array;
  readonly inKinds: Uint8Array;
  /** Edges out of each node: `outTargets` holds where each one goes. */
  readonly outOffsets: Uint32Array;
  readonly outTargets: Uint32Array;
  readonly outKinds: Uint8Array;
}

/**
 * The whole graph: nodes, and every edge twice. The rows are `fwd` (out of each node) and `rev`
 * (into it); the `GraphLayout` fields are views of the same arrays, not copies.
 */
export class Graph implements GraphLayout {
  readonly nodes: NodeTable;
  /** Edge kind names; an edge's kind byte is a position here. */
  readonly kinds: string[];
  /** Edges as stored, in attack direction. */
  readonly fwd: Csr;
  /** The same edges turned around. */
  readonly rev: Csr;
  /** Each node's place in entity id order (decision 18). */
  readonly rank: Uint32Array;
  readonly nameOf: (v: number) => string;
  readonly idOf: (id: string) => number | undefined;

  constructor(nodes: NodeTable, kinds: string[], fwd: Csr, rev: Csr, rank: Uint32Array) {
    this.nodes = nodes;
    this.kinds = kinds;
    this.fwd = fwd;
    this.rev = rev;
    this.rank = rank;
    this.nameOf = (v) => nodes.id(v);
    this.idOf = (id) => nodes.lookup(id);
  }

  public get nodeCount(): number {
    return this.fwd.nodeCount;
  }

  public get edgeCount(): number {
    return this.fwd.edgeCount;
  }

  public get inOffsets(): Uint32Array {
    return this.rev.offsets;
  }

  public get inSources(): Uint32Array {
    return this.rev.targets;
  }

  public get inKinds(): Uint8Array {
    return this.rev.kinds;
  }

  public get outOffsets(): Uint32Array {
    return this.fwd.offsets;
  }

  public get outTargets(): Uint32Array {
    return this.fwd.targets;
  }

  public get outKinds(): Uint8Array {
    return this.fwd.kinds;
  }
}

/** What a node may carry beside its id. */
export interface NodeFacts {
  subType?: string;
  crownJewel?: boolean;
}

/** `@kbn/graph-algorithms`'s `GraphBuilder`, with a node's facts as an option of `intern`. */
export interface GraphBuilder {
  /** The dense number of a string id, adding the node if it is new. A node seen before keeps its first facts. */
  readonly intern: (id: string, facts?: NodeFacts) => number;
  readonly nameOf: (v: number) => string;
  readonly nodeCount: () => number;
  readonly addEdge: (from: number, kind: string, to: number) => void;
  /** Builds the graph. The builder cannot be used afterwards. */
  readonly build: () => Graph;
}

/** A graph built a node and an edge at a time. */
export function graphBuilder(): GraphBuilder {
  let nodes: NodeTable | null = new NodeTable();
  const kinds: string[] = [];
  const codes = new Map<string, number>();
  let edges: EdgeList | null = new EdgeList();
  const open = () => {
    if (nodes === null || edges === null) throw new Error('a graph builder is built once');
    return [nodes, edges] as const;
  };
  const code = (kind: string) => {
    const known = codes.get(kind);
    if (known !== undefined) return known;
    if (kinds.length === 256)
      throw new Error(`${kind} is edge kind number 256; a kind is one byte`);
    codes.set(kind, kinds.length);
    return kinds.push(kind) - 1;
  };
  return {
    intern: (id, facts) => {
      const table = open()[0];
      const before = table.size;
      const [subType, crownJewel] = [facts?.subType ?? '', facts?.crownJewel ?? false];
      const node = table.add(id, subType, crownJewel);
      // A node keeps its first facts (`NodeTable.add`): refuse others rather than drop them.
      const differ = () =>
        table.subType(node) !== subType || table.crownJewels().includes(node) !== crownJewel;
      if (facts !== undefined && node < before && differ()) {
        throw new Error(`${id} was interned with other facts; give a node's facts the first time`);
      }
      return node;
    },
    nameOf: (v) => open()[0].id(v),
    nodeCount: () => open()[0].size,
    addEdge: (from, kind, to) => open()[1].push(from, to, code(kind)),
    build: () => {
      const [table, list] = open();
      [nodes, edges] = [null, null];
      table.shrinkToFit();
      return buildGraph(table, kinds, list);
    },
  };
}

export function buildCsr(nodeCount: number, edges: EdgeList, direction: Direction): Csr {
  const edgeCount = edges.length;
  if (edgeCount > 0xffffffff)
    throw new Error(`${edgeCount} edges pass the 4.29 billion u32 offsets hold`);
  const forward = direction === 'forward';
  // Each node's count one slot late, so the running sum lands on the start of each node.
  const offsets = new Uint32Array(nodeCount + 1);
  for (const c of edges.chunks) {
    for (let i = 0; i < c.length; i++) {
      const [src, dst] = [c.src[i], c.dst[i]];
      if (src >= nodeCount || dst >= nodeCount) {
        throw new Error(`edge ${src} → ${dst}: an end is not a node (the table has ${nodeCount})`);
      }
      offsets[(forward ? src : dst) + 1]++;
    }
  }
  for (let n = 0; n < nodeCount; n++) offsets[n + 1] += offsets[n];
  const nextSlot = offsets.slice(0, nodeCount);
  const targets = new Uint32Array(edgeCount);
  const kinds = new Uint8Array(edgeCount);
  for (const c of edges.chunks) {
    for (let i = 0; i < c.length; i++) {
      const from = forward ? c.src[i] : c.dst[i];
      const slot = nextSlot[from]++;
      targets[slot] = forward ? c.dst[i] : c.src[i];
      kinds[slot] = c.kind[i];
    }
  }
  return new Csr(offsets, targets, kinds);
}

/** Both arrays and the ranks. The caller drops the edge list when this returns. */
export function buildGraph(nodes: NodeTable, kinds: string[], edges: EdgeList): Graph {
  const n = nodes.size;
  const fwd = buildCsr(n, edges, 'forward');
  const rev = buildCsr(n, edges, 'reverse');
  return new Graph(nodes, kinds, fwd, rev, nodes.ranks());
}

/** Bytes held, per structure, named as the Rust report names them. */
export function graphMemory(g: Graph): MemoryRow[] {
  return [
    ...g.nodes.memory(),
    ...g.fwd.memory('fwd'),
    ...g.rev.memory('rev'),
    { name: 'nodes.rank', bytes: g.rank.byteLength },
  ];
}

/**
 * A small graph from `[src, kind, dst]` names, for tests. A node's sub type is the part of its
 * name before the first `:` (`role:Oncall` is a `role`), or `node` without one.
 */
export function graphFromTriples(
  triples: readonly (readonly [string, string, string])[],
  crownJewels: readonly string[]
): Graph {
  const nodes = new NodeTable();
  const kinds: string[] = [];
  const edges = new EdgeList();
  const add = (name: string) => {
    const colon = name.indexOf(':');
    return nodes.add(name, colon < 0 ? 'node' : name.slice(0, colon), crownJewels.includes(name));
  };
  for (const [src, kind, dst] of triples) {
    const [s, d] = [add(src), add(dst)];
    let k = kinds.indexOf(kind);
    if (k < 0) k = kinds.push(kind) - 1;
    edges.push(s, d, k);
  }
  crownJewels.forEach(add);
  return buildGraph(nodes, kinds, edges);
}
