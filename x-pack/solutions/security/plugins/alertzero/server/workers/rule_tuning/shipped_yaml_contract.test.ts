/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { createWorkflowLiquidEngine } from '@kbn/workflows';
import {
  ALERTZERO_ACTION_ADD_RULE_EXCEPTION_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID } from '@kbn/alertzero-common';
import {
  ENVELOPE_FIELDS,
  INVESTIGATION_ID,
  describeWorkerWorkflowContracts,
  getManagedYaml,
  reportNamed,
  reportOnDevModeClient,
  reportStepsOf,
} from '../../step_types/report_worker_outcome/shipped_yaml_contract.test_helpers';
import { SHIPPED_YAML_CONTRACTS } from './shipped_yaml_contract.fixture';

describe('shipped Rule Tuning Worker YAML and the reportWorkerOutcome schema', () => {
  describeWorkerWorkflowContracts(SHIPPED_YAML_CONTRACTS);

  describe('as the debug log prints them', () => {
    describe('exception comment settlement', () => {
      const id = '0b6c1f9e-3a2d-4c5e-8f7a-9d1b2c3e4f5a';
      const action = parse(getManagedYaml(ALERTZERO_ACTION_ADD_RULE_EXCEPTION_WORKFLOW_ID)) as {
        steps: Array<{ name: string; with?: { message?: string } }>;
      };
      const failureTemplate =
        action.steps.find((step) => step.name === 'fail_exception_write')?.with?.message ?? '';
      const liquid = createWorkflowLiquidEngine();
      const writeError = (status: number, body = 'response body') =>
        liquid.parseAndRenderSync(failureTemplate, {
          steps: {
            create_exception: {
              error: { message: `Failed to create rule exception: HTTP ${status}: ${body}` },
            },
          },
        });
      const report = (proposal: {
        status: string;
        decision?: string;
        executionError?: string;
        previousExecutionError?: string;
      }) =>
        reportOnDevModeClient(
          reportNamed(
            reportStepsOf(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID),
            'report_exception_comment_outcome'
          ),
          {
            steps: {
              read_exception_comment_outcome: {
                output: { id, actionInput: { comments: ['Analyst wording'] }, ...proposal },
              },
              build_exception_comment: { output: { text: 'Original wording' } },
            },
          },
          SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID
        );

      it('reports the successful edited write after a failed attempt', () => {
        expect(
          report({
            status: 'succeeded',
            decision: 'approved',
            previousExecutionError: writeError(403),
          })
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
            write_failure: 'none',
          },
        });
      });

      it.each([
        ['failed', { executionError: writeError(400, 'mentions HTTP 403') }, 'validation'],
        ['failed', { executionError: writeError(500, 'mentions HTTP 400') }, 'other'],
        ['aborted', { previousExecutionError: writeError(403) }, 'permission'],
        ['failed', { executionError: 'Rule read failed: HTTP 403' }, 'none'],
        ['expired', { previousExecutionError: writeError(403) }, 'none'],
        ['no_action', { decision: 'dismissed', previousExecutionError: writeError(403) }, 'none'],
      ] as const)('classifies writes for a %s proposal', (status, proposal, failure) => {
        expect(report({ status, ...proposal })?.payload).toMatchObject({
          comment_written: false,
          write_failure: failure,
        });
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
