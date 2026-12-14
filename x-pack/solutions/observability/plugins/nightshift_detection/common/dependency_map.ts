/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** `ki` is the service topology's dependencies; `calls` is observed calls (nothing produces it yet). */
export type DependencyEdgeKind = 'ki' | 'calls';

export interface DependencyEdge {
  source: string;
  target: string;
  kind: DependencyEdgeKind;
  /** True when an observed edge links the same pair; a `ki` edge alone is false. */
  corroborated: boolean;
  /** Epoch milliseconds of the read that saw the edge. */
  observed_at: number;
}

export type DependencyEdgeDraft = Omit<DependencyEdge, 'observed_at'>;

export type DependencyCoverage = 'complete' | 'partial' | 'unavailable';

/** Why a map is `partial`; `stale` serves the last complete map after a failed refresh. */
export type DependencyPartialReason = 'truncated' | 'no_service_nodes' | 'no_topology' | 'stale';

export interface DependencyEdges {
  edges: DependencyEdge[];
  coverage: DependencyCoverage;
  /** Set when `coverage` is `partial`. */
  reason?: DependencyPartialReason;
  /** Whether a service node has exactly this name; unset when the map has no service node or was not read. */
  in_topology?: boolean;
}

/** `downstream` is a dependency of the root, `upstream` depends on it. */
export type DependencyDirection = 'downstream' | 'upstream';

export interface DependencyGraphEdge extends DependencyEdge {
  direction: DependencyDirection;
}

export interface DependencyGraph {
  root: string;
  /** Nearest first, downstream before upstream at the same hop; at most `max_graph_edges`. */
  edges: DependencyGraphEdge[];
  /** How many edges past the limit were left out; unset when none were. */
  omitted_edges?: number;
  coverage: DependencyCoverage;
  /** Set when `coverage` is `partial`. */
  reason?: DependencyPartialReason;
  in_topology?: boolean;
}

export interface IDependencyMap {
  /** Edges touching `service`, matched by exact topology name. */
  edgesOf: (params: { service: string; sourceId: string }) => Promise<DependencyEdges>;
  /** `service` as root with its edges up to `depth` hops; `coverage` and `in_topology` describe the root only. */
  neighborhoodOf: (params: {
    service: string;
    sourceId: string;
    depth: number;
  }) => Promise<DependencyGraph>;
}
