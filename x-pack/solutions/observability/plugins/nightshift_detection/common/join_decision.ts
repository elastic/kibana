/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinCandidate, JoinRelation } from './join_candidates';

/** What decides a join without the judge, and what is left for it. */
export interface JoinDecisionSettings {
  /** Turn it off and every candidate goes to the judge, so evals can compare the two. */
  deterministic_accept: boolean;
  /** Relations that join with no judge. Per-relation windows stay in `JoinSettings`. */
  accept_relations: readonly JoinRelation[];
  /** At most this many candidates go to the judge, best first; values under 1 count as 1. */
  max_ask_candidates: number;
}

/**
 * - `accepted_relation`: the single best accepted candidate joins.
 * - `no_candidates`: nothing is related, so the signal opens its own event.
 * - `uncertain`: no candidate is accepted, so the judge picks among them or none.
 * - `tied_accept`: two or more candidates share the top accepted rank; the judge picks.
 * - `acceptance_off`: acceptance is switched off; `would_join` says what it would have done.
 */
export type JoinDecisionRule =
  | 'accepted_relation'
  | 'no_candidates'
  | 'uncertain'
  | 'tied_accept'
  | 'acceptance_off';

export type JoinDecision =
  | { decision: 'join'; rule: 'accepted_relation'; candidate: JoinCandidate }
  | { decision: 'new'; rule: 'no_candidates' }
  | { decision: 'ask'; rule: 'uncertain' | 'tied_accept'; candidates: JoinCandidate[] }
  | {
      decision: 'ask';
      rule: 'acceptance_off';
      candidates: JoinCandidate[];
      would_join: JoinCandidate;
    };
