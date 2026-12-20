/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The part of a graph that reaches a set of seeds, read hop by hop as `multiSeedWalk` reads it:
 * each hop asks for the edges into the frontier, so every node that reaches a seed is read with
 * every edge into it, once, and nothing else is. Built as the graph the crown jewel algorithms
 * take (`crownJewelJob`), with the seeds marked as its crown jewels.
 */
import type { EdgeReader, WalkHop } from '../types';
import { graphBuilder } from './graph';
import type { Graph } from './graph';

export interface ReachingGraphOptions {
  /** Stop reading, with the cap outcome, once more edges than this have been read. */
  readonly maxEdgesRead: number;
  readonly signal: AbortSignal;
  /** Called after each hop of the walk. */
  readonly onHop?: (hop: WalkHop) => void;
}

/** The graph, read to its end; or the cap outcome, with the counts and no graph. */
export type ReachingGraph =
  | {
      readonly outcome: 'completed';
      readonly graph: Graph;
      readonly edgesRead: number;
      readonly hops: number;
    }
  | { readonly outcome: 'cap'; readonly edgesRead: number; readonly hops: number };

export async function readReachingGraph(
  reader: EdgeReader,
  seedIds: readonly string[],
  { maxEdgesRead, signal, onHop }: ReachingGraphOptions
): Promise<ReachingGraph> {
  const builder = graphBuilder();
  let frontier = [...new Set(seedIds)].map((seedId) =>
    builder.intern(seedId, { crownJewel: true })
  );
  let edgesRead = 0;
  let hops = 0;

  // A node is new exactly when interning it adds it, so the node table is the visited set.
  for (let hop = 1; frontier.length > 0; hop++) {
    signal.throwIfAborted();
    const next: number[] = [];
    for await (const page of reader.edgesInto(frontier.map(builder.nameOf))) {
      for (const { fromId, kind, toId } of page) {
        const before = builder.nodeCount();
        const from = builder.intern(fromId);
        if (from === before) next.push(from);
        builder.addEdge(from, kind, builder.intern(toId));
      }
      edgesRead += page.length;
      if (edgesRead > maxEdgesRead) {
        onHop?.({ hop, frontierSize: frontier.length, edgesRead });
        return { outcome: 'cap', edgesRead, hops };
      }
      signal.throwIfAborted();
    }
    onHop?.({ hop, frontierSize: frontier.length, edgesRead });
    if (next.length > 0) hops++;
    frontier = next;
  }
  return { outcome: 'completed', graph: builder.build(), edgesRead, hops };
}
