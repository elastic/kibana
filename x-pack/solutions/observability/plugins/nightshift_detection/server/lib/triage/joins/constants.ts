/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinRelation, JoinSettings } from '../../../../common/join_candidates';
import type { JoinDecisionSettings } from '../../../../common/join_decision';

/** A fixed rank per relation, for ordering candidates only. */
export const JOIN_RELATION_SCORE: Readonly<Record<JoinRelation, number>> = {
  same_entity: 6,
  source_wide_event: 5,
  ki_edge: 4,
  shared_node: 3,
  shared_dependency: 2,
  same_source: 1,
};

/** Starting values, not measured ones; tune them with evals. */
export const JOIN_SETTINGS: JoinSettings = {
  window_minutes: {
    same_entity: 60,
    source_wide_event: 60,
    ki_edge: 30,
    shared_node: 60,
    shared_dependency: 30,
    same_source: 60,
  },
  max_event_age_minutes: 6 * 60,
  max_shared_dependency_fan_in: 10,
};

/**
 * Nothing joins on its own: the same entity inside a window does not show the same problem, so the
 * triager picks. `accept_relations` is what would join with acceptance on, and what `would_join`
 * reports. `source_wide_event` is left out of it until a replay on real data shows it is needed:
 * it links a service to a source-level event with no node in common.
 */
export const JOIN_DECISION_SETTINGS: JoinDecisionSettings = {
  deterministic_accept: false,
  accept_relations: ['same_entity'],
  max_ask_candidates: 3,
};
