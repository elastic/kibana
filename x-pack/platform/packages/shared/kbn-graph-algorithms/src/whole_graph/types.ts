/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What the package asks of its callers: where the graph comes from (`EdgeReader`) and where the
 * daily job's results go (`ResultsWriter`). Neither is implemented here: the package knows graphs,
 * not Elasticsearch, Kibana or any index. The co-processor's own reader of the Entity Store and
 * writer of the daily side index are in `src/es/` and `src/steps/daily.ts`.
 */
import type { DailyResults } from './daily_job';
import type { EdgeList } from './edge_list';
import type { Graph } from './graph';
import type { NodeTable } from './id_table';

/** Bytes one structure holds; `used` when part of it is room for growth. */
export interface MemoryRow {
  name: string;
  bytes: number;
  used?: number;
}

/**
 * How much of a graph a job may read, as `@kbn/graph-algorithms`'s `maxEdgesRead`: memory is what
 * bounds a job that holds the graph, and a time budget does not. Left out, no cap.
 */
export interface GraphLimits {
  /** Stop, with the cap outcome, when the graph has more nodes than this. */
  readonly maxNodes?: number;
  /** Stop reading, with the cap outcome, once more links than this have been read. */
  readonly maxEdgesRead?: number;
}

/** A job that stopped at its cap: what it had counted, and no result, partial or not. */
export interface Capped {
  readonly outcome: 'cap';
  readonly nodesRead: number;
  readonly edgesRead: number;
}

/** Whether `limits` is passed by these counts. */
export const pastCap = (limits: GraphLimits, nodes: number, edges: number): boolean =>
  (limits.maxNodes !== undefined && nodes > limits.maxNodes) ||
  (limits.maxEdgesRead !== undefined && edges > limits.maxEdgesRead);

/**
 * A source of nodes and links for a job that holds the whole graph in memory. The nodes come first,
 * so each link can be stored as two dense ids the moment it is read; a link with an end that is not
 * a node is the reader's to count or refuse.
 *
 * `@kbn/graph-algorithms` names its reader the same and gives it `edgesInto(nodeIds)`, the edges into
 * a walk's frontier, a page at a time: what a walk from a few seeds reads. This reader reads it all,
 * once, for the jobs that need every node (A4 to A8).
 */
export interface EdgeReader {
  /** Every node, its sub type, and whether it is a crown jewel; or the cap outcome, if the reader stops at `limits.maxNodes`. */
  readonly readNodes: (limits?: GraphLimits) => Promise<NodeTable | Capped>;
  /**
   * Every link between two of those nodes, as dense ids; a link's kind byte is a position in `kinds`.
   * Or the cap outcome, if the reader stops once it has read more than `limits.maxEdgesRead`. A
   * reader may ignore the limits: `readGraph` checks the counts again.
   */
  readonly readEdges: (
    nodes: NodeTable,
    limits?: GraphLimits
  ) => Promise<{ kinds: string[]; edges: EdgeList } | Capped>;
}

/** Where the daily job's results go: one call, once every algorithm has run. */
export interface ResultsWriter<Stats = unknown> {
  readonly write: (graph: Graph, results: DailyResults) => Promise<Stats>;
}
