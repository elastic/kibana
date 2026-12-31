/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinCandidate, JoinRelation } from './join_candidates';

/**
 * What settles which event a signal joins without asking the triager, and what is left for it. It
 * says nothing about whether the triager is called for a `new` or `join` decision: the caller owns that.
 */
export interface JoinDecisionSettings {
  /** Turn it off and every candidate goes to the triager, so evals can compare the two. */
  deterministic_accept: boolean;
  /** Relations that join without asking the triager which event. Per-relation windows stay in `JoinSettings`. */
  accept_relations: readonly JoinRelation[];
  /**
   * At most this many candidates go to the triager, best first; values under 1 and `NaN` count as 1,
   * `Infinity` lifts the limit. A tie at the top accepted rank is sent whole, even past it.
   */
  max_ask_candidates: number;
}

/**
 * - `accepted_relation`: the single best accepted candidate joins.
 * - `no_candidates`: nothing is related, so the signal opens its own event.
 * - `uncertain`: no candidate is accepted, so the triager picks among them or none.
 * - `tied_accept`: two or more candidates share the top accepted rank; the triager picks among all of them.
 * - `acceptance_off`: acceptance is off and the best candidate would have joined; `would_join`
 *   names it. With acceptance off, the other two `ask` rules keep their own name.
 */
export type JoinDecisionRule =
  | 'accepted_relation'
  | 'no_candidates'
  | 'uncertain'
  | 'tied_accept'
  | 'acceptance_off';

interface JoinAsk {
  decision: 'ask';
  /** What the triager is shown, best first. */
  candidates: JoinCandidate[];
  /** Related events left out by the limit, so the triager knows the list is not every one. */
  omitted: number;
}

export type JoinDecision =
  | { decision: 'join'; rule: 'accepted_relation'; candidate: JoinCandidate }
  | { decision: 'new'; rule: 'no_candidates' }
  | (JoinAsk & { rule: 'uncertain' | 'tied_accept' })
  | (JoinAsk & { rule: 'acceptance_off'; would_join: JoinCandidate });
