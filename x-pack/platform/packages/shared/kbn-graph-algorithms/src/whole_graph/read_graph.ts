/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A graph from any `EdgeReader`: its nodes, then its links, then both neighbor arrays. */
import { buildGraph } from './graph';
import type { Graph } from './graph';
import { pastCap } from './types';
import type { Capped, EdgeReader, GraphLimits } from './types';

/** The graph, read to its end; or the cap outcome, with the counts and no graph. */
export type ReadOutcome = { readonly outcome: 'completed'; readonly graph: Graph } | Capped;

/**
 * Read the graph and build it, within `limits`. The reader is handed the limits so it can stop
 * early; one that does not is checked once it has read. The edge list is freed once the neighbor
 * arrays hold its links.
 */
export async function readGraph(
  reader: EdgeReader,
  limits: GraphLimits = {}
): Promise<ReadOutcome> {
  const capped = limits.maxNodes !== undefined || limits.maxEdgesRead !== undefined;
  const nodes = await (capped ? reader.readNodes(limits) : reader.readNodes());
  if ('outcome' in nodes) return nodes;
  if (pastCap(limits, nodes.size, 0))
    return { outcome: 'cap', nodesRead: nodes.size, edgesRead: 0 };
  const read = await (capped ? reader.readEdges(nodes, limits) : reader.readEdges(nodes));
  if ('outcome' in read) return read;
  const { kinds, edges } = read;
  const edgesRead = edges.length;
  if (pastCap(limits, nodes.size, edgesRead)) {
    edges.chunks.length = 0;
    return { outcome: 'cap', nodesRead: nodes.size, edgesRead };
  }
  const graph = buildGraph(nodes, kinds, edges);
  edges.chunks.length = 0;
  return { outcome: 'completed', graph };
}
