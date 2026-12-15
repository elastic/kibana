/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinRelation, JoinSettings } from '../../../../common/join_candidates';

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
