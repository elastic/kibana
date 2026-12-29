/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID } from '@kbn/workflows/managed';
import { SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID } from '@kbn/alertzero-common';
import {
  ENVELOPE_FIELDS,
  INVESTIGATION_ID,
  describeWorkerWorkflowContracts,
  reportNamed,
  reportOnDevModeClient,
  reportStepsOf,
} from '../../step_types/report_worker_outcome/shipped_yaml_contract.test_helpers';
import { SHIPPED_YAML_CONTRACTS } from './shipped_yaml_contract.fixture';

describe('shipped Rule Tuning Worker YAML and the reportWorkerOutcome schema', () => {
  describeWorkerWorkflowContracts(SHIPPED_YAML_CONTRACTS);

  describe('as the debug log prints them', () => {
    it('reports an edited comment and the prior write failure without reporting either text', () => {
      const id = '0b6c1f9e-3a2d-4c5e-8f7a-9d1b2c3e4f5a';
      expect(
        reportOnDevModeClient(
          reportNamed(
            reportStepsOf(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID),
            'report_exception_comment_outcome'
          ),
          {
            steps: {
              read_exception_comment_outcome: {
                output: {
                  id,
                  decision: 'approved',
                  status: 'succeeded',
                  actionInput: { comments: ['Analyst wording'] },
                  previousExecutionError: 'Could not save the exception item. HTTP 403',
                },
              },
              build_exception_comment: { output: { text: 'Original wording' } },
            },
          },
          SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID
        )
      ).toEqual({
        eventType: 'alertzero_rule_tuning_exception_comment_outcome',
        payload: {
          ...ENVELOPE_FIELDS,
          watch_tag: 'watch-detection',
          worker_id: 'system-security-detection-rule-tuning',
          proposal_id: id,
          operation: 'create',
          comment_written: true,
          comment_edited: true,
          write_failure: 'permission',
        },
      });
    });

    it('reports a Rule Tuning review whose approved query change was applied', () => {
      expect(
        reportOnDevModeClient(
          reportNamed(
            reportStepsOf(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID),
            'report_review_completed'
          ),
          {
            steps: {
              find_or_create_investigation: {
                output: { investigationConversationId: INVESTIGATION_ID },
              },
              diagnose_rule: {
                output: { structured_output: { change_type: 'query', confidence: 'high' } },
              },
              fetch_rule: {
                output: { enabled: true, rule_source: { type: 'internal' }, type: 'saved_query' },
              },
              propose_query: { output: { decision: 'approved', status: 'succeeded' } },
              record_preview_outcome: {
                output: {
                  current_alert_count: 12,
                  current_succeeded: true,
                  proposed_alert_count: 3,
                  proposed_succeeded: true,
                },
              },
              record_proposal_action_decision: {
                output: { applied: true, approved: true, dismissed: false },
              },
              resolve_applied: { output: { landed: true } },
            },
          },
          SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID
        )
      ).toEqual({
        eventType: 'alertzero_rule_tuning_review_completed',
        payload: {
          ...ENVELOPE_FIELDS,
          watch_tag: 'watch-detection',
          worker_id: 'system-security-detection-rule-tuning',
          applied: true,
          approved_not_applied: false,
          backtest_ran: true,
          backtest_reduced_alerts: true,
          change_type: 'query',
          confidence: 'high',
          decision: 'approved',
          entry_gate: 'skipped',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          // The YAML sends the rule's own `saved_query`; the step maps it.
          rule_type: 'query',
          rule_unavailable: false,
        },
      });
    });
  });
});
