/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityRowsReader, GraphReader } from '@kbn/entity-store/server';
import { EdgeList, NodeTable } from '@kbn/graph-algorithms';
import type { Capped, GraphLimits, GraphScan, WholeGraphReader } from '@kbn/graph-algorithms';
import { CROWN_JEWEL_CRITICALITY } from '../blast_radius/crown_jewels';

// The Entity Store's graph reader as the reader the graph algorithms take: the entities become the
// node table, each with a number, and each relationship is stored as the numbers of its two ends
// the moment it's read, so no entity id is held twice. A relationship with an end that isn't an
// entity of the space is dropped and counted.

/** A kind is stored in one byte per relationship. */
const MAX_KINDS = 256;

/** What a read of the graph came to, filled in as it goes. */
export interface GraphReadStats {
  entities: number;
  crownJewels: number;
  /** Relationships Elasticsearch returned, the dropped ones included. */
  relationshipsRead: number;
  /** Relationships with an end that isn't an entity of the space. */
  relationshipsDropped: number;
  readEntitiesSeconds: number;
  readRelationshipsSeconds: number;
}

export const newGraphReadStats = (): GraphReadStats => ({
  entities: 0,
  crownJewels: 0,
  relationshipsRead: 0,
  relationshipsDropped: 0,
  readEntitiesSeconds: 0,
  readRelationshipsSeconds: 0,
});

const secondsSince = (from: number): number => (performance.now() - from) / 1000;

export const toWholeGraphReader = (
  reader: GraphReader,
  stats: GraphReadStats
): WholeGraphReader => ({
  readNodes: async (limits?: GraphLimits): Promise<NodeTable | Capped> => {
    const startedAt = performance.now();
    // Counted first: the table is sized once, and a space past the cap isn't read at all.
    const count = await reader.countEntities();
    if (limits?.maxNodes !== undefined && count > limits.maxNodes) {
      stats.entities = count;
      stats.readEntitiesSeconds = secondsSince(startedAt);
      return { outcome: 'cap', nodesRead: count, edgesRead: 0 };
    }
    const nodes = new NodeTable(count);
    for await (const page of reader.entities()) {
      for (const { entityId, subType, criticality } of page) {
        nodes.add(entityId, subType, criticality === CROWN_JEWEL_CRITICALITY);
      }
    }
    nodes.shrinkToFit();
    stats.entities = nodes.size;
    stats.crownJewels = nodes.crownJewels().length;
    stats.readEntitiesSeconds = secondsSince(startedAt);
    return nodes;
  },

  readEdges: async (
    nodes: NodeTable,
    limits?: GraphLimits
  ): Promise<{ kinds: string[]; edges: EdgeList } | Capped> => {
    const startedAt = performance.now();
    const kinds: string[] = [];
    const kindNumbers = new Map<string, number>();
    const numberOf = (kind: string): number => {
      const known = kindNumbers.get(kind);
      if (known !== undefined) return known;
      if (kinds.length === MAX_KINDS) {
        throw new Error(`The graph has more than ${MAX_KINDS} kinds of relationship`);
      }
      kindNumbers.set(kind, kinds.length);
      return kinds.push(kind) - 1;
    };
    const edges = new EdgeList();
    for await (const page of reader.relationships()) {
      for (const { entityId, kind, targetEntityId } of page) {
        const from = nodes.lookup(entityId);
        const to = nodes.lookup(targetEntityId);
        if (from === undefined || to === undefined) stats.relationshipsDropped++;
        else edges.push(from, to, numberOf(kind));
      }
      stats.relationshipsRead += page.length;
      if (limits?.maxEdgesRead !== undefined && stats.relationshipsRead > limits.maxEdgesRead) {
        // Returning ends the reader's scan and closes its point in time.
        stats.readRelationshipsSeconds = secondsSince(startedAt);
        return { outcome: 'cap', nodesRead: nodes.size, edgesRead: stats.relationshipsRead };
      }
    }
    stats.readRelationshipsSeconds = secondsSince(startedAt);
    return { kinds, edges };
  },
});

/**
 * The Entity Store's rows reader as a read of the graph for the passes: every entity in the
 * reader's order, with the relationships its arrays hold. The time spent waiting for a page is
 * told apart from the time the pass spends on its rows. `onPage` is called as each page arrives,
 * for a caller that watches its memory as it reads.
 */
export const toGraphScan =
  (reader: EntityRowsReader, onPage?: () => void): GraphScan =>
  async (idsOnly, row) => {
    let waitedMs = 0;
    let askedAt = performance.now();
    for await (const page of reader.rows(idsOnly)) {
      waitedMs += performance.now() - askedAt;
      onPage?.();
      for (const { entityId, targetEntityIds, kinds } of page) {
        row(entityId, targetEntityIds, kinds);
      }
      askedAt = performance.now();
    }
    return waitedMs / 1000;
  };
