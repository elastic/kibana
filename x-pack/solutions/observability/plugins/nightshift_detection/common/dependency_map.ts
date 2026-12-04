/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Where an edge comes from: `ki` the service topology's dependencies, `calls` one service's calls
 * to another as the logs show them. Only `ki` edges are read today; nothing produces `calls` yet.
 */
export type DependencyEdgeKind = 'ki' | 'calls';

/** One dependency between two services of a source, read from `source` to `target`. */
export interface DependencyEdge {
  source: string;
  target: string;
  kind: DependencyEdgeKind;
  /**
   * Whether the logs back the edge. An observed edge (`calls`) is true by contract, the logs are
   * its source. A `ki` edge is true only when an observed edge links the same pair, in either
   * direction, so false means the knowledge indicators claim it and the logs did not show it. Until
   * the logs are read, every edge is false.
   */
  corroborated: boolean;
  /** Epoch milliseconds of the read that saw the edge. */
  observed_at: number;
}

/** An edge before the read that saw it stamps `observed_at`. */
export type DependencyEdgeDraft = Omit<DependencyEdge, 'observed_at'>;

/**
 * How much of the map was read: `complete` every part, `partial` the topology was cut, had no
 * service to build edges from, or the last complete map is served after a failed refresh (the
 * `reason` of the answer says which), `unavailable` no map exists for the source.
 */
export type DependencyCoverage = 'complete' | 'partial' | 'unavailable';

/**
 * Why a map is `partial`. `truncated`: the topology was cut, edges may be missing. `no_service_nodes`:
 * the topology has dependencies but no node of the subtype `service`, so no edge could be built; a
 * subtype this code does not know is likelier than a source without services. `no_topology`: the
 * topology has no node at all, as before the source's knowledge indicators exist, so no edge can be
 * known yet. `stale`: the last complete map is served after a refresh failed, so its edges may be
 * out of date.
 */
export type DependencyPartialReason = 'truncated' | 'no_service_nodes' | 'no_topology' | 'stale';

/**
 * The edges of one service and how much of the map backs them.
 *
 * An empty `edges` is not "no dependencies". With `in_topology: true` the service is a node of the
 * knowledge indicators' topology and no edge touches it: unproven, not broken, because the
 * extraction often builds only some of a system's edges, and a service with dependencies reads the
 * same as one that has none. With `in_topology: false` no service node has this exact name (case
 * included): the service may be missing from the topology, or only spelled another way, so resolve
 * the name before reading it as absent.
 */
export interface DependencyEdges {
  edges: DependencyEdge[];
  coverage: DependencyCoverage;
  /** Set when `coverage` is `partial`. */
  reason?: DependencyPartialReason;
  /**
   * Whether a service node of the topology has the service's name. Left out when no map was read,
   * and when the map has no service node (`no_topology`, `no_service_nodes`), where every name
   * would be absent. Under a `truncated` or `stale` map, `false` may be a node that was cut or has
   * gone.
   */
  in_topology?: boolean;
}

/**
 * Which way an edge of a graph runs from its root: `downstream` is a dependency of the root (or of
 * one of its dependencies), `upstream` a service that depends on it.
 */
export type DependencyDirection = 'downstream' | 'upstream';

/** An edge of a graph, and which side of the root it is on. */
export interface DependencyGraphEdge extends DependencyEdge {
  direction: DependencyDirection;
}

/** One service, its neighbourhood, and how much of the map backs it. */
export interface DependencyGraph {
  /** The service asked about. */
  root: string;
  /** Nearest first, downstream before upstream; at most `max_graph_edges`. */
  edges: DependencyGraphEdge[];
  /** How many edges past the limit were left out; unset when none were. */
  omitted_edges?: number;
  coverage: DependencyCoverage;
  /** Set when `coverage` is `partial`. */
  reason?: DependencyPartialReason;
  /** Whether the topology has a service node for the root; see {@link DependencyEdges.in_topology}. */
  in_topology?: boolean;
}

/** The service dependency map; read it with `edgesOf` or `neighborhoodOf`. */
export interface IDependencyMap {
  /**
   * Edges that touch `service` in the source's map. `service` is the name the source's service
   * topology gives the service, matched exactly (case included): the map does not normalise it, so
   * a caller that holds another spelling (a log's `service.name`) resolves it first. An empty list
   * is not "no dependencies": read `in_topology` too (see {@link DependencyEdges}). With
   * `unavailable` coverage nothing was read.
   */
  edgesOf: (params: { service: string; sourceId: string }) => Promise<DependencyEdges>;
  /**
   * `service` as the root, with what it depends on (`downstream`) and what depends on it, so what a
   * problem in it could reach (`upstream`), each up to `depth` hops (1 is its own). Same name
   * matching, coverage, `reason` and `in_topology` as `edgesOf`; a map that was not read gives the
   * root and no edges, `unavailable`. `in_topology` and `coverage` describe the root only: a
   * neighbour the walk reaches may have no edge of its own, and `depth` 0 returns no edge.
   */
  neighborhoodOf: (params: {
    service: string;
    sourceId: string;
    depth: number;
  }) => Promise<DependencyGraph>;
}
