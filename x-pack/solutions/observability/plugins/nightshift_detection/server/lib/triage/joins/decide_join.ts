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

/** Not a number counts as 1, like any value under 1; `Infinity` lifts the cap. */
const getAskLimit = (maxAskCandidates: number): number =>
  Number.isNaN(maxAskCandidates) ? 1 : Math.max(1, Math.floor(maxAskCandidates));

/**
 * Settles the clear cases from `scoreJoinCandidates`: with acceptance on, the best candidate joins
 * when its relation is accepted and no other candidate shares its rank; no candidate means a new
 * event; anything else goes to the triager with at most `max_ask_candidates` of them, or every
 * candidate of a tie at the top. A lower candidate never joins past a stronger one. It never
 * re-checks a window; scoring owns those.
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

  const askLimit = getAskLimit(settings.max_ask_candidates);
  const sendBest = (count: number) => {
    const sent = ranked.slice(0, count);
    return { decision: 'ask' as const, candidates: sent, omitted: ranked.length - sent.length };
  };
  const [best] = ranked;
  if (!settings.accept_relations.includes(best.relation)) {
    return { ...sendBest(askLimit), rule: 'uncertain' };
  }

  // Two live events at the same accepted rank: picking one by tie-break would be a guess, and so
  // would cutting the tie to the limit, so every tied candidate goes even past it.
  const tiedCount = ranked.filter(({ score }) => score === best.score).length;
  if (tiedCount > 1) {
    return { ...sendBest(Math.max(askLimit, tiedCount)), rule: 'tied_accept' };
  }
  if (!settings.deterministic_accept) {
    return { ...sendBest(askLimit), rule: 'acceptance_off', would_join: best };
  }
  return { decision: 'join', rule: 'accepted_relation', candidate: best };
};
