/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const POLICIES_TEST_IDS = {
  tab: 'aiSecurityPolicies',
  row: (id: string) => `aiSecurityPolicy-${id}`,
  values: (id: string) => `aiSecurityPolicyValues-${id}`,
  preview: (id: string) => `aiSecurityPolicyPreview-${id}`,
  publish: (id: string) => `aiSecurityPolicyPublish-${id}`,
  toggle: (id: string) => `aiSecurityPolicyToggle-${id}`,
  watchlist: 'aiSecurityPolicyWatchlist',
  watchlistView: 'aiSecurityPolicyWatchlistView',
  finding: (key: string) => `aiSecurityPolicyFinding-${key}`,
} as const;
