/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyEdge, DependencyGraphEdge } from '../../../common/dependency_map';

export type ReachDirection = 'downstream' | 'upstream';

/**
 * Breadth-first edges reached from `service` in `direction`, up to `depth` hops. A reached service
 * is not walked again, so a cycle ends; the edge that closes it is returned once.
 */
export const getReachedEdges = ({
  edges,
  service,
  depth,
  direction,
}: {
  edges: readonly DependencyEdge[];
  service: string;
  depth: number;
  direction: ReachDirection;
}): DependencyEdge[] => {
  const isDownstream = direction === 'downstream';
  const from = (edge: DependencyEdge) => (isDownstream ? edge.source : edge.target);
  const to = (edge: DependencyEdge) => (isDownstream ? edge.target : edge.source);

  const byStart = new Map<string, DependencyEdge[]>();
  for (const edge of edges) {
    const starting = byStart.get(from(edge));
    if (starting) {
      starting.push(edge);
    } else {
      byStart.set(from(edge), [edge]);
    }
  }

  const found: DependencyEdge[] = [];
  const reached = new Set([service]);
  let frontier = [service];

  for (let hop = 0; hop < depth && frontier.length > 0; hop += 1) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const edge of byStart.get(current) ?? []) {
        found.push(edge);
        const end = to(edge);
        if (!reached.has(end)) {
          reached.add(end);
          next.push(end);
        }
      }
    }
    frontier = next;
  }
  return found;
};

/** Downstream then upstream edges of `service`; an edge both walks reach is returned once, as `downstream`. */
export const getNeighborhood = ({
  edges,
  service,
  depth,
}: {
  edges: readonly DependencyEdge[];
  service: string;
  depth: number;
}): DependencyGraphEdge[] => {
  const downstream = getReachedEdges({ edges, service, depth, direction: 'downstream' });
  const seen = new Set(downstream);
  const upstream = getReachedEdges({ edges, service, depth, direction: 'upstream' }).filter(
    (edge) => !seen.has(edge)
  );
  return [
    ...downstream.map((edge) => ({ ...edge, direction: 'downstream' as const })),
    ...upstream.map((edge) => ({ ...edge, direction: 'upstream' as const })),
  ];
};
