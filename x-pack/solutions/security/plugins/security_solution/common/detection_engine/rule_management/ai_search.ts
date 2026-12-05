/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Status of AI search for installed rules in the current space. */
export const RULE_AI_SEARCH_STATUS_URL = '/internal/detection_engine/rules/ai_search';
/**
 * Installs the workflow of the space, bound to a service account. The browser then turns the
 * workflow on with the Workflows API, with the privileges of the user.
 */
export const RULE_AI_SEARCH_ENABLE_URL = '/internal/detection_engine/rules/ai_search/_enable';
/** Turns off the workflow of the space. */
export const RULE_AI_SEARCH_DISABLE_URL = '/internal/detection_engine/rules/ai_search/_disable';
/**
 * Starts a full compare of the rules of the space with the search index. With `rebuild: true`, it
 * first deletes the documents of the space.
 */
export const RULE_AI_SEARCH_RUN_URL = '/internal/detection_engine/rules/ai_search/_run';

/** The service account that the workflow of each space runs as. */
export const RULE_AI_SEARCH_SERVICE_ACCOUNT_NAME = 'security_rule_search';
/**
 * The built-in role of the service account. It is the read-only reserved role: no built-in role
 * gives only "read rules" yet.
 */
export const RULE_AI_SEARCH_SERVICE_ACCOUNT_ROLE = 'viewer';

/** An AI search returns at most this many rules, best first, with no paging. */
export const RULE_AI_SEARCH_MAX_RESULTS = 50;
/** A filter that keeps more rules than this makes the search fall back to the keyword search. */
export const RULE_AI_SEARCH_MAX_FILTERED_RULES = 10_000;
/** The rules changed event carries at most this many rule ids, more means a full compare. */
export const RULE_AI_SEARCH_MAX_EVENT_RULE_IDS = 100;
/** The panel warns when the last complete compare is older than this. */
export const RULE_AI_SEARCH_STALE_COMPARE_MS = 60 * 60 * 1000;

/** Why AI search is not available, in the order the gate checks it. */
export type RuleAiSearchGateReason =
  | 'feature_flag_off'
  | 'license'
  | 'ai_features_off'
  | 'service_accounts_off'
  | 'models_missing';

export type RuleAiSearchGate = { open: true } | { open: false; reason: RuleAiSearchGateReason };

/** Which search a rules search ran. */
export type RuleSearchMode = 'legacy' | 'ai';

/**
 * Why a search with the AI option did not run as a full AI search:
 * - a gate reason, or the workflow of the space is off (`not_enabled`), or its first copy is not
 *   complete (`first_copy_incomplete`): the keyword search ran;
 * - the filter keeps more than 10,000 rules (`too_many_filtered_rules`): the keyword search ran;
 * - the index request failed (`index_failed`): the keyword search ran;
 * - the reranker failed (`rerank_failed`): the AI search ran, with no score cut.
 */
export type RuleAiSearchReason =
  | RuleAiSearchGateReason
  | 'not_enabled'
  | 'first_copy_incomplete'
  | 'too_many_filtered_rules'
  | 'index_failed'
  | 'rerank_failed';

export interface RuleAiSearchStatusResponse {
  gate: RuleAiSearchGate;
  /** The workflow of the space is enabled: this is what "AI search is on" means. */
  enabled: boolean;
  /** The id of the workflow of the space. */
  workflowId: string;
  /** The service account the installed workflow runs as. */
  serviceAccountId?: string;
  /** The first full compare of the space completed. */
  firstCopyComplete: boolean;
  /** Time of the last complete compare (ISO 8601). */
  lastCompareAt?: string;
  /** Documents in the index for the space, and rules in the space that the user can read. */
  progress?: { indexed: number; total: number };
}

export interface RuleAiSearchEnableRequestBody {
  serviceAccountId: string;
}

export interface RuleAiSearchRunRequestBody {
  rebuild?: boolean;
}
