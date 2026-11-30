/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const RULE_AI_SEARCH_SETTINGS_URL = '/internal/detection_engine/rules/ai_search';
export const RULE_AI_SEARCH_WORKFLOW_BATCH_SIZE = 50;

export interface RuleAiSearchStatus {
  status: 'unavailable' | 'off' | 'indexing' | 'ready' | 'error';
  workflowId?: string;
}
