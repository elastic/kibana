/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { POLICY_SCHEDULE, getPolicyRuleIdPrefix } from './policy_definitions';

/** The watchlist of users with a policy finding that matches now. One per space, found again by its name. */
export const POLICY_WATCHLIST_NAME = 'AI policy findings';
export const POLICY_WATCHLIST_DESCRIPTION =
  'Users whose AI tool account has a policy finding that matches now.';
export const POLICY_WATCHLIST_SOURCE_NAME = 'ai-policy-findings';
export const POLICY_WATCHLIST_INDEX = '.rule-events';

/**
 * 1, so no score moves: where `securitySolution:scoreAiPolicyFindings` is on a finding is already an input
 * to the user's score, and a modifier above 1 would count it twice.
 */
export const POLICY_WATCHLIST_RISK_MODIFIER = 1;

/** Two runs of a policy ago, as date math: a user leaves the list once their finding stops matching. */
export const getPolicyWatchlistRangeStart = (every: string = POLICY_SCHEDULE): string => {
  const match = /^(\d+)([smhd])$/.exec(every);
  return match ? `now-${Number(match[1]) * 2}${match[2]}` : 'now-30m';
};

/** A stable ID per space, made the way the Privileged Users watchlist makes its own. */
export const getPolicyWatchlistSavedObjectId = (namespace: string): string =>
  `ai-policy-findings-watchlist-id-${namespace}`;
export const getPolicyWatchlistSourceSavedObjectId = (namespace: string): string =>
  `ai-policy-findings-source-id-${namespace}`;

/**
 * The watchlist's one index source. Fixed in code: the sync reads it as Kibana and not with a user's key, so
 * the index and the query are never read from what is stored.
 */
export const buildPolicyWatchlistSource = (space: string) => ({
  type: 'index' as const,
  name: POLICY_WATCHLIST_SOURCE_NAME,
  enabled: true,
  managed: true,
  indexPattern: POLICY_WATCHLIST_INDEX,
  // The store holds the account at `user.email`; a rule event holds it at `data.user.email`.
  identifierField: 'user.email',
  sourceIdentifierField: 'data.user.email',
  queryRule: `space_id: "${space}" and rule.id: ${getPolicyRuleIdPrefix(
    space
  )}* and status: "breached"`,
  range: { start: getPolicyWatchlistRangeStart(), end: 'now' },
});
