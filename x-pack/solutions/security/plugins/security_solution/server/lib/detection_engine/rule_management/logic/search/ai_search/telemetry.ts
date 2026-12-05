/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts } from '@kbn/core/server';
import type {
  RuleAiSearchReason,
  RuleSearchMode,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';

/** One event for each search with the AI option. It holds no search text and no rule names. */
export interface RuleAiSearchTelemetryEvent {
  /** Where the search came from. */
  source: 'rules_table' | 'agent_tool';
  /** Which search ran. */
  searchMode: RuleSearchMode;
  /** Why the search was not a full AI search. */
  reason?: RuleAiSearchReason;
  results: number;
  durationMs: number;
  /** A filter limited the search. */
  filtered: boolean;
}

export const DETECTION_RULE_AI_SEARCH_EVENT: EventTypeOpts<RuleAiSearchTelemetryEvent> = {
  eventType: 'detection_rule_ai_search',
  schema: {
    source: {
      type: 'keyword',
      _meta: { description: 'Where the search came from: rules_table or agent_tool' },
    },
    searchMode: {
      type: 'keyword',
      _meta: { description: 'Which search ran: ai or legacy (the keyword search)' },
    },
    reason: {
      type: 'keyword',
      _meta: {
        description: 'Why the search was not a full AI search, e.g. index_failed',
        optional: true,
      },
    },
    results: { type: 'long', _meta: { description: 'Number of rules in the response' } },
    durationMs: { type: 'long', _meta: { description: 'Duration of the search in milliseconds' } },
    filtered: { type: 'boolean', _meta: { description: 'A filter limited the search' } },
  },
};
