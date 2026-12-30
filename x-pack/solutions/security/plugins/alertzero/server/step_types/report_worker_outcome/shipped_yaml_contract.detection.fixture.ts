/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID,
  ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
} from '@kbn/alertzero-common';
import type { WorkerWorkflowContract } from './shipped_yaml_contract.test_helpers';
import { CHANGED_STATUS, FOUND_INVESTIGATION } from './shipped_yaml_contract.test_helpers';

/**
 * The Rule Tuning and Rule Coverage Workers' workflows with report steps, and runs where every
 * report step's guard passes, the way the engine would have them.
 */
export const SHIPPED_YAML_CONTRACTS: WorkerWorkflowContract[] = [
  {
    contexts: [
      {
        consts: { no_rows: [] },
        steps: {
          collect_active_rules: { output: { expected: 1 } },
          harvest_fp_alerts_by_rule: { output: { values: [] } },
          list_active_reviews: { output: { results: [] } },
          list_enabled_rules: { output: { data: [] } },
          resolve_enabled_rules: { output: { rule_revision_keys: ',' } },
          resolve_fanout_rows: { output: { rows: [['rule-1'], ['rule-2']] } },
          resolve_screened_rules: { output: { count: 2 } },
          resolve_read_failure: { output: { failed: false } },
          screen_rule_fp_rates: { output: { values: [] } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          harvest_fp_alerts_by_rule: { error: { message: 'search failed' } },
          list_active_reviews: { error: { message: 'HTTP 500' } },
          resolve_read_failure: { output: { failed: true } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          list_enabled_rules: { error: { message: 'HTTP 500' } },
          resolve_read_failure: { output: { failed: true } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          resolve_read_failure: { output: { failed: true } },
          screen_rule_fp_rates: { error: { message: 'search failed' } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          list_enabled_rules: { output: { data: [], total: 10001 } },
          resolve_enabled_rules: { output: { rule_revision_keys: ',', truncated: true } },
          resolve_fanout_rows: { output: { rows: [['rule-1']] } },
          resolve_read_failure: { output: { failed: false } },
        },
      },
    ],
    workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
    workflowId: ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID,
  },
  {
    contexts: [
      {
        steps: {
          close_investigation_declined: { output: CHANGED_STATUS },
          find_or_create_investigation: FOUND_INVESTIGATION,
        },
      },
      {
        steps: {
          close_investigation_applied: { output: CHANGED_STATUS },
          find_or_create_investigation: FOUND_INVESTIGATION,
          diagnose_rule: {
            output: { structured_output: { change_type: 'query', confidence: 'low' } },
          },
          fetch_rule: {
            output: { enabled: true, rule_source: { type: 'external' }, type: 'machine_learning' },
          },
          propose_query: { output: { decision: 'approved', status: 'succeeded' } },
          record_preview_outcome: {
            output: {
              current_alert_count: 4,
              current_succeeded: true,
              proposed_alert_count: 1,
              proposed_succeeded: true,
            },
          },
          record_proposal_action_decision: {
            output: {
              applied: true,
              approved: true,
              dismissed: false,
              proposal_id: '0b6c1f9e-3a2d-4c5e-8f7a-9d1b2c3e4f5a',
            },
          },
        },
      },
      {
        steps: {
          close_investigation_dismissed: { output: CHANGED_STATUS },
          find_or_create_investigation: FOUND_INVESTIGATION,
          diagnose_rule: { output: { structured_output: { change_type: 'other' } } },
          fetch_rule: { output: { enabled: true, type: 'a_type_added_later' } },
          propose_manual: { output: { decision: 'dismissed', status: 'no_action' } },
          record_proposal_action_decision: {
            output: { applied: false, approved: false, dismissed: true },
          },
        },
      },
      { steps: { fetch_rule: { error: { message: 'HTTP 404: not found' } } } },
    ],
    workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
    workflowId: ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
  },
  {
    contexts: [
      {
        consts: { no_rows: [] },
        steps: {
          collect_active_indicators: { output: { count: 2 } },
          list_active_reviews: { output: { results: [] } },
          resolve_dispatch_batch: { output: { indicators: [{ _id: 'ki-1' }] } },
          resolve_search_unreadable: { output: { unreadable: false } },
          search_pending_indicators: { output: { hits: { total: { value: 6 } } } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          collect_active_indicators: { output: { count: 100 } },
          resolve_dispatch_batch: { output: { indicators: [] } },
          resolve_search_unreadable: { output: { unreadable: false } },
          search_pending_indicators: { output: { hits: { total: { value: 6 } } } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          resolve_search_unreadable: { output: { unreadable: true } },
          search_pending_indicators: { error: { message: 'search failed' } },
        },
      },
      {
        consts: { no_rows: [] },
        steps: {
          resolve_search_unreadable: { output: { unreadable: false } },
          search_pending_indicators: { error: { message: 'index_not_found_exception' } },
        },
      },
      { steps: { check_context_engine: { error: { message: 'HTTP 404: Not Found' } } } },
    ],
    workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
    workflowId: ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
  },
  {
    contexts: [
      {
        steps: {
          close_investigation_resolved: { output: CHANGED_STATUS },
          coverage_check: { output: { structured_output: { verdict: 'covered_disabled' } } },
          find_or_create_investigation: FOUND_INVESTIGATION,
          mark_processed: { output: { result: 'updated' } },
          propose_enable: { output: { decision: 'approved', status: 'succeeded' } },
          record_decision: {
            output: {
              applied: true,
              approved: true,
              dismissed: false,
              proposal_id: '3c5e7a9b-2d4f-4b6a-8c1e-5f7a9b1c3d5e',
            },
          },
          refetch_rule: { output: { enabled: true, type: 'eql' } },
          resolve_rule: { output: { enabled: false, immutable: false, type: 'eql' } },
          resolve_outcome: {
            output: { enable_approved_not_applied: false, install_approved_not_applied: false },
          },
        },
      },
      {
        steps: {
          close_investigation_dismissed: { output: CHANGED_STATUS },
          coverage_check: { output: { structured_output: { verdict: 'no_coverage' } } },
          find_or_create_investigation: FOUND_INVESTIGATION,
          record_decision: { output: { applied: false, approved: false, dismissed: true } },
          run_rule_creation: {
            output: { created: false, decision: 'dismissed', skip_reason: '' },
          },
        },
      },
      {
        steps: {
          close_investigation_no_rule: { output: CHANGED_STATUS },
          coverage_check: { output: { structured_output: { verdict: 'no_coverage' } } },
          find_or_create_investigation: FOUND_INVESTIGATION,
          mark_processed: { output: { result: 'updated' } },
          record_decision: { output: { applied: false, approved: false, dismissed: false } },
          resolve_outcome: { output: { creation_no_rule: true } },
          run_rule_creation: {
            output: {
              created: false,
              no_rule: true,
              reviewed: false,
              skip_reason: 'No data source exists for the gap.',
            },
          },
        },
      },
      {
        steps: {
          close_investigation_retry: { output: CHANGED_STATUS },
          coverage_check: { output: { structured_output: { verdict: 'no_coverage' } } },
          find_or_create_investigation: FOUND_INVESTIGATION,
          record_decision: { output: { applied: false, approved: false, dismissed: false } },
          resolve_outcome: { output: { creation_retry: true } },
          run_rule_creation: {
            output: {
              created: false,
              no_rule: false,
              proposed: false,
              reviewed: false,
              skip_reason: 'The interval was a placeholder.',
            },
          },
        },
      },
      { steps: { read_ki: { output: { hits: { total: { value: 0 } } } } } },
      {
        steps: {
          close_investigation_declined: { output: CHANGED_STATUS },
          find_or_create_investigation: FOUND_INVESTIGATION,
          propose_entry: { output: { decision: 'dismissed', status: 'no_action' } },
        },
      },
    ],
    workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
    workflowId: ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID,
  },
];
