/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  POLICY_WATCHLIST_DESCRIPTION,
  POLICY_WATCHLIST_NAME,
  POLICY_WATCHLIST_RISK_MODIFIER,
  buildPolicyWatchlistSource,
  getPolicyWatchlistSavedObjectId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_watchlist';

/**
 * The built-in watchlist of users with an AI policy finding that matches now, one per space. It is added to
 * the prebuilt list only where the `entityAnalyticsAiSecurityPoc` experimental feature is on.
 *
 * Its one source is an index source over `.rule-events` that the sync reads as Kibana, from the index and
 * query set here (see `entity_sources/built_in_index_sources.ts`).
 */
export const getAiPolicyFindingsWatchlist = (namespace: string) => ({
  id: getPolicyWatchlistSavedObjectId(namespace),
  name: POLICY_WATCHLIST_NAME,
  description: POLICY_WATCHLIST_DESCRIPTION,
  managed: true,
  riskModifier: POLICY_WATCHLIST_RISK_MODIFIER,
  entitySources: [buildPolicyWatchlistSource(namespace)],
});
