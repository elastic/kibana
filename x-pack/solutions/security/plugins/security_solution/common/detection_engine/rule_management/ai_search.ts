/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Whether AI search can run and is on in the space, and the progress of its first sync. */
export const RULE_AI_SEARCH_STATUS_URL = '/internal/detection_engine/rules/ai_search';
/** Turns AI search on in the space: the service account, the workflow and the first sync. */
export const RULE_AI_SEARCH_ENABLE_URL = '/internal/detection_engine/rules/ai_search/_enable';
/** Turns the workflow of the space off. The documents of the space stay. */
export const RULE_AI_SEARCH_DISABLE_URL = '/internal/detection_engine/rules/ai_search/_disable';
/** Starts a sync now. With `rebuild: true`, the run first deletes the documents of the space. */
export const RULE_AI_SEARCH_RUN_URL = '/internal/detection_engine/rules/ai_search/_run';

/** The one service account that the workflow of every space runs as. */
export const RULE_AI_SEARCH_SERVICE_ACCOUNT_NAME = 'security_rule_search';
/** No built-in role gives only "read detection rules". `viewer` is read-only and exists everywhere. */
export const RULE_AI_SEARCH_SERVICE_ACCOUNT_ROLE = 'viewer';

/** An AI search returns at most this many rules, best first, with no paging and no sort. */
export const RULE_AI_SEARCH_MAX_RESULTS = 50;
/** An AI search with a Rules table filter that keeps more rules than this fails. */
export const RULE_AI_SEARCH_MAX_FILTERED_RULES = 10_000;
/** Rule settings warns when the last full compare is older than this. */
export const RULE_AI_SEARCH_STALE_COMPARE_MS = 60 * 60 * 1000;

/** Why AI search cannot run at all, in the order the gate checks it. */
export type RuleAiSearchGateReason =
  | 'feature_flag_off'
  | 'license'
  | 'ai_features_off'
  | 'service_accounts_off'
  | 'models_missing';

export type RuleAiSearchGate = { open: true } | { open: false; reason: RuleAiSearchGateReason };

/**
 * Why an AI search failed. A 400 means a setting or the request must change, a 503 means try
 * again later.
 */
export type RuleAiSearchErrorReason =
  | RuleAiSearchGateReason
  | 'not_enabled'
  | 'first_sync_running'
  | 'too_many_filtered_rules'
  | 'index_failed'
  | 'rerank_failed';

/** The body of an error response of an AI search. */
export interface RuleAiSearchErrorResponse {
  message: string;
  status_code: 400 | 503;
  reason: RuleAiSearchErrorReason;
}

export interface RuleAiSearchStatusResponse {
  gate: RuleAiSearchGate;
  /** The workflow of the space is installed and on: AI search is on in the space. */
  enabled: boolean;
  /** The id of the workflow of the space, for its run history in the Workflows UI. */
  workflowId: string;
  /** The first full compare of the space, or the last Rebuild, ended with no error. */
  firstSyncComplete: boolean;
  /** The time of the last full compare that ended with no error (ISO 8601). */
  lastCompareAt?: string;
  /** While the first sync runs: the rule documents of the space, and the rules of the space. */
  progress?: { indexed: number; total: number };
}

export interface RuleAiSearchRunRequestBody {
  rebuild?: boolean;
}
