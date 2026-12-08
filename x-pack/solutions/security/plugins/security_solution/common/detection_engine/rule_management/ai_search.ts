/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** An AI search returns at most this many rules, best first, with no paging and no sort. */
export const RULE_AI_SEARCH_MAX_RESULTS = 50;
/** An AI search with a Rules table filter that keeps more rules than this fails. */
export const RULE_AI_SEARCH_MAX_FILTERED_RULES = 10_000;
/** Each Elasticsearch request of an AI search fails after this time. */
export const RULE_AI_SEARCH_TIMEOUT_MS = 5_000;
/** Rule settings warns when the last full sync is older than this. */
export const RULE_AI_SEARCH_STALE_SYNC_MS = 60 * 60 * 1000;
