/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinCandidate } from '../../../../common/join_candidates';
import type { JoinDecision, JoinDecisionSettings } from '../../../../common/join_decision';
import { JOIN_DECISION_SETTINGS } from './constants';

/** Best first, one candidate per event; a stable sort keeps the order `scoreJoinCandidates` gave. */
const rankCandidates = (candidates: readonly JoinCandidate[]): JoinCandidate[] => {
  const seen = new Set<string>();
  return [...candidates]
    .sort((a, b) => b.score - a.score)
    .filter(({ event_id: eventId }) => {
      if (seen.has(eventId)) {
        return false;
      }
      seen.add(eventId);
      return true;
    });
};

/**
 * Settles the clear cases from `scoreJoinCandidates`: the best candidate joins when its relation is
 * accepted and no other candidate shares its rank, no candidate means a new event, and anything
 * else goes to the judge with at most `max_ask_candidates` of them. A lower candidate never joins
 * past a stronger one. It never re-checks a window; scoring owns those.
 */
export const decideJoin = ({
  candidates,
  settings = JOIN_DECISION_SETTINGS,
}: {
  candidates: readonly JoinCandidate[];
  settings?: JoinDecisionSettings;
}): JoinDecision => {
  const ranked = rankCandidates(candidates);
  if (ranked.length === 0) {
    return { decision: 'new', rule: 'no_candidates' };
  }

  const askCandidates = ranked.slice(
    0,
    Number.isFinite(settings.max_ask_candidates)
      ? Math.max(1, Math.floor(settings.max_ask_candidates))
      : 1
  );
  const [best] = ranked;
  if (!settings.accept_relations.includes(best.relation)) {
    return { decision: 'ask', rule: 'uncertain', candidates: askCandidates };
  }

  // Two live events at the same accepted rank: picking one by tie-break would be a guess.
  if (ranked.some((candidate) => candidate !== best && candidate.score === best.score)) {
    return { decision: 'ask', rule: 'tied_accept', candidates: askCandidates };
  }
  if (!settings.deterministic_accept) {
    return {
      decision: 'ask',
      rule: 'acceptance_off',
      candidates: askCandidates,
      would_join: best,
    };
  }
  return { decision: 'join', rule: 'accepted_relation', candidate: best };
};
