/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinRelation, JoinSettings } from '../../../../common/join_candidates';

/**
 * A fixed rank per relation, used to order candidates and nothing else. A direct edge is stronger
 * evidence than a shared target, which is stronger than two readings about the source itself.
 */
export const JOIN_RELATION_SCORE: Readonly<Record<JoinRelation, number>> = {
  same_entity: 4,
  ki_edge: 3,
  shared_dependency: 2,
  same_source: 1,
};

/**
 * Starting values, not measured ones. The windows come from the lab runs (an event kept attracting
 * unrelated signals when open for long), and the age limit and the fan-in cap are guesses to tune
 * with evals.
 */
export const JOIN_SETTINGS: JoinSettings = {
  window_minutes: {
    same_entity: 60,
    ki_edge: 30,
    shared_dependency: 30,
    same_source: 60,
  },
  max_event_age_minutes: 6 * 60,
  max_shared_dependency_fan_in: 10,
};
