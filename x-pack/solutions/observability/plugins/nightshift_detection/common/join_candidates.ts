/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyCoverage, DependencyEdge, DependencyPartialReason } from './dependency_map';
import type { DetectionSignal } from './detection_signal';

/**
 * How a signal relates to an open event, strongest first. Every relation is an exact check on what
 * the engine holds: an entity, a source, an edge of the dependency map. Relations that need
 * reading log text, such as shared request ids or a service named in a row, are the judge's.
 * - `same_entity`: a member is about the same entity, or names a topology node the signal names, in
 *   the same source.
 * - `ki_edge`: a node of a member and a node of the signal are one edge apart, in either direction.
 * - `shared_dependency`: a node of each depends on the same target. A shared caller is not one.
 * - `same_source`: a member and the signal are both about the source itself and name no node, so
 *   nothing finer links them.
 */
export const JOIN_RELATIONS = [
  'same_entity',
  'ki_edge',
  'shared_dependency',
  'same_source',
] as const;

export type JoinRelation = (typeof JOIN_RELATIONS)[number];

type JoinEntity = DetectionSignal['data']['entity'];

/** What join scoring reads of a breached signal. */
export interface JoinSignal {
  source_id: string;
  entity: JoinEntity;
  /**
   * Names of the topology nodes the signal is about, as the topology names them; the topology does
   * not say what a node is. A signal whose entity has several (a knowledge indicator linking more
   * than one) has the source as entity, so this is what the topology relations run on. The
   * entity's name also counts when it is a `service`.
   */
  nodes?: readonly string[];
  /** Epoch milliseconds; the time every window and the age limit are measured at. */
  bucket_end: number;
}

/** What join scoring reads of one member of an open event. */
export interface JoinMember {
  source_id: string;
  entity: JoinEntity;
  /** As on {@link JoinSignal}. */
  nodes?: readonly string[];
  /** Epoch milliseconds. */
  last_seen: number;
}

/** An open event as join scoring reads it; the caller leaves out events that are not open. */
export interface JoinEvent {
  event_id: string;
  /** Epoch milliseconds. */
  created_at: number;
  /**
   * Epoch milliseconds the current episode started, for an event that reopened (#2072). The age
   * limit counts from it, so an old event that just reopened attracts joins like a new one.
   */
  reopened_at?: number;
  members: readonly JoinMember[];
}

/** An open event a signal could join, with how they are related. */
export interface JoinCandidate {
  event_id: string;
  relation: JoinRelation;
  /** What the relation runs through: the shared entity or node, the other node or the shared target. */
  via: string;
  /** Whole minutes from the event's last member activity to the signal, never negative. */
  minutes_apart: number;
  /** A fixed rank per relation, for ordering only. It decides nothing. */
  score: number;
  reasons: string[];
}

/** What the dependency map said about the signal's nodes. */
export interface JoinDependencies {
  /**
   * Directed edges, `source` depends on `target`: the edges of the signal's nodes, of the nodes
   * of the events' members and of the signal's own targets. Fan-in of a target is counted
   * over these edges, so a target whose edges were not read looks like a small one.
   */
  edges: readonly DependencyEdge[];
  /**
   * The weakest `coverage` of the `edgesOf` reads behind `edges`: `unavailable` if any read was,
   * else `partial` if any was, else `complete`. Topology relations are skipped on `unavailable`.
   */
  coverage: DependencyCoverage;
  reason?: DependencyPartialReason;
  /** Whether at least one of the signal's nodes is in the topology under its exact name. */
  in_topology?: boolean;
}

/**
 * Whether the topology relations could run. A missing map is never read as "no relation": the
 * judge and the activity log can tell the two apart.
 */
export type JoinTopology =
  | { status: 'not_applicable'; reason: 'signal_names_no_node' | 'not_read' }
  | {
      status: 'read';
      coverage: DependencyCoverage;
      reason?: DependencyPartialReason;
      in_topology?: boolean;
    };

export interface JoinScoring {
  /** Best first: by relation, then fewer minutes apart, then more members, then event id. */
  candidates: JoinCandidate[];
  topology: JoinTopology;
}

/**
 * Minutes after an event's last member activity a relation still attracts a signal; 0 turns the
 * relation off.
 */
export interface JoinSettings {
  window_minutes: Readonly<Record<JoinRelation, number>>;
  /** Events created longer ago than this get no candidate; their own series continue them. */
  max_event_age_minutes: number;
  /** A shared target that more services depend on than this links nothing: it is shared infrastructure. */
  max_shared_dependency_fan_in: number;
}
