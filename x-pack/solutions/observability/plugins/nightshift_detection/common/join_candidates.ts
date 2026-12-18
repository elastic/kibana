/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyCoverage, DependencyEdge, DependencyPartialReason } from './dependency_map';
import type { DetectionSignal } from './detection_signal';

/**
 * How a signal relates to an open event, strongest first; each is an exact check, none reads log text.
 * - `same_entity`: a member is about the same entity, or the signal names exactly one node, a
 *   service member names it too, and few services depend on it (read from a complete map).
 * - `source_wide_event`: a service signal, and a member about the source itself that names no node.
 *   One way: a source-level signal against a service member has no relation.
 * - `ki_edge`: a node of each is one edge apart, in either direction.
 * - `shared_node`: a member names a node the signal names, but not under the `same_entity` terms:
 *   the signal names several nodes, the member is not a service, the map was not read in full, or
 *   more services depend on the node than the cap allows. Weaker than `same_entity`: it only ever asks.
 * - `shared_dependency`: a node of each depends on the same target (a shared caller is not one).
 * - `same_source`: both are about the source itself and name no node.
 */
export const JOIN_RELATIONS = [
  'same_entity',
  'source_wide_event',
  'ki_edge',
  'shared_node',
  'shared_dependency',
  'same_source',
] as const;

export type JoinRelation = (typeof JOIN_RELATIONS)[number];

type JoinEntity = DetectionSignal['data']['entity'];

/** What join scoring reads of a breached signal. */
export interface JoinSignal {
  source_id: string;
  entity: JoinEntity;
  /** Topology node names the signal is about, besides a service entity's own name; `resolveNodes` keeps only ids the topology has. */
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
  /** Epoch milliseconds the current episode started, for a reopened event; the age limit counts from it. */
  reopened_at?: number;
  members: readonly JoinMember[];
}

/** An open event a signal could join, with how they are related. */
export interface JoinCandidate {
  event_id: string;
  relation: JoinRelation;
  /** What the relation runs through: the shared entity or node, the other node or the shared target. */
  via: string;
  /** Whole minutes from where the relation's window starts (the matching member's `last_seen` for `source_wide_event`, otherwise the event's last member activity) to the signal, never negative. */
  minutes_apart: number;
  /** A fixed rank per relation, for ordering only. It decides nothing. */
  score: number;
  reasons: string[];
}

/** What the dependency map said about the signal's nodes. */
export interface JoinDependencies {
  /** Directed edges (`source` depends on `target`) of the signal's nodes, the members' nodes and the signal's targets. */
  edges: readonly DependencyEdge[];
  /** The weakest `coverage` of the reads behind `edges`; topology relations are skipped on `unavailable`. */
  coverage: DependencyCoverage;
  reason?: DependencyPartialReason;
  /** Whether at least one of the signal's nodes is in the topology under its exact name. */
  in_topology?: boolean;
}

/** Whether the topology relations could run; a missing map is not "no relation". */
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

/** Minutes after an event's last member activity a relation still attracts a signal; 0 turns it off. */
export interface JoinSettings {
  window_minutes: Readonly<Record<JoinRelation, number>>;
  /** Events created longer ago than this get no candidate; their own series continue them. */
  max_event_age_minutes: number;
  /** A shared target that more services depend on than this links nothing: it is shared infrastructure. */
  max_shared_dependency_fan_in: number;
}
