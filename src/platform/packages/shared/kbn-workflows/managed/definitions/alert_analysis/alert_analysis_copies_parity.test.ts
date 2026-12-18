/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SECURITY_ALERT_ANALYSIS_WORKFLOW } from '.';
import {
  compareWorkflowSteps,
  formatStepParityReport,
  type RewrittenStep,
} from './workflow_step_parity.test_helpers';
import { ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW } from '../alertzero/floor_alert_analysis';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

interface AlertAnalysisCopy {
  /** Shown in the test name. */
  label: string;
  /** Returns the YAML of the copy. */
  getYaml: () => string;
  /** The steps of the original that the copy removes. The reviewer approves this list. */
  approvedRemoved: string[];
  /** The steps that only the copy has. A copy is a removal, so most have none. The reviewer approves this list. */
  approvedAdded?: string[];
  /** The steps that the copy rewrites. The reviewer approves this list. */
  approvedRewritten: RewrittenStep[];
}

/**
 * Every copy of the alert analysis workflow registers itself here. The test makes each copy a
 * removal that a reviewer can check: every step that a copy keeps is identical to the original,
 * the copy adds no step, and the removed and rewritten steps match the approved lists.
 *
 * PR 2 (AlertZero Alert Triage copy) and PR 3 (workflow library copy) add their entry.
 */
const ALERT_ANALYSIS_COPIES: AlertAnalysisCopy[] = [
  {
    label: 'The Alert Triage classification copy',
    getYaml: () => ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW.yaml,
    approvedRemoved: [
      'fetch_runtime_config',
      'apply_caller_input_overrides',
      'build_pending_filter_expr',
      'bypass_dedup_for_worker',
      'require_worker_flag_for_caller_alerts',
      'fail_caller_alerts_without_worker_flag',
      'reject_duplicate_caller_alert_ids',
      'reject_multi_rule_caller_alerts',
      'set_rule_context',
      'derive_rule_context_from_alerts',
      'set_alert_counts',
      'count_caller_alerts',
      'set_enrichment_anchor',
      'anchor_on_caller_alerts',
      'runAgent_step',
      'accumulate_batch_output_verdicts_gate',
      'write_standalone_verdict_note',
      'add_verdict_note_to_alert',
      'write_standalone_tags',
      'set_tags',
      'has_tags_to_remove',
      'remove_stale_tags',
      'add_result_tags',
      'build_grouped_counts_summary_gate',
    ],
    approvedRewritten: [
      { name: 'set_runtime_config_variables', changedFields: ['with'] },
      { name: 'set_caller_overrides', changedFields: ['with'] },
      { name: 'require_caller_alerts_nonempty', changedFields: ['condition'] },
      { name: 'fail_empty_caller_alerts', changedFields: ['with'] },
      { name: 'fail_duplicate_caller_alert_ids', changedFields: ['with'] },
      { name: 'fail_multi_rule_caller_alerts', changedFields: ['with'] },
      { name: 'analysis_enabled', changedFields: ['condition'] },
      { name: 'classify_alert_batches', changedFields: ['foreach'] },
      { name: 'build_agent_message', changedFields: ['with'] },
      { name: 'template_alerts_text', changedFields: ['with'] },
      { name: 'post_batch_failure_comment', changedFields: ['if'] },
      { name: 'accumulate_batch_summary_gate', changedFields: ['condition'] },
      { name: 'post_batch_progress_comment', changedFields: ['if'] },
      { name: 'collect_verdict_ids', changedFields: ['if'] },
      { name: 'set_missing_alert_ids', changedFields: ['if'] },
      { name: 'apply_verdicts', changedFields: ['foreach'] },
      { name: 'set_missing_alert_ids_on_skip', changedFields: ['if'] },
    ],
  },
  {
    label: 'The workflow library copy',
    getYaml: () => readManagedWorkflowYaml(__dirname, 'alert_analysis_library_template.yaml'),
    approvedRemoved: [
      'accumulate_batch_output_verdicts_gate',
      'accumulate_batch_summary',
      'accumulate_batch_summary_gate',
      'accumulate_output_verdict',
      'accumulate_worker_output_verdict',
      'anchor_on_caller_alerts',
      'apply_auto_close_override',
      'apply_caller_alert_counts',
      'apply_caller_enrichment_anchor',
      'apply_caller_input_overrides',
      'apply_connector_by_feature',
      'apply_max_floor',
      'apply_rule_from_caller_alerts',
      'build_batch_output_verdicts',
      'build_batch_summary_entry',
      'build_generated_summary',
      'build_grouped_counts_summary',
      'build_grouped_counts_summary_gate',
      'build_host_entities',
      'build_host_entity',
      'build_output_verdict',
      'build_user_entities',
      'build_user_entity',
      'bypass_dedup_for_worker',
      'clear_pending_filter_for_worker',
      'collapse_max_threshold_if_min_provided',
      'collect_unique_entity_names',
      'collect_verdict_ids',
      'compute_caller_alert_id_counts',
      'compute_caller_unique_rule_count',
      'count_caller_alerts',
      'derive_rule_context_from_alerts',
      'fail_caller_alerts_without_worker_flag',
      'fail_duplicate_caller_alert_ids',
      'fail_empty_caller_alerts',
      'fail_if_duplicate_caller_alert_ids',
      'fail_if_multi_rule_caller_alerts',
      'fail_multi_rule_caller_alerts',
      'fetch_runtime_config',
      'merge_batch_output_verdicts',
      'post_batch_failure_comment',
      'post_batch_progress_comment',
      'push_host_entity',
      'push_user_entity',
      'reject_duplicate_caller_alert_ids',
      'reject_multi_rule_caller_alerts',
      'require_caller_alerts_nonempty',
      'require_worker_flag_for_caller_alerts',
      'reset_batch_output_verdicts',
      'select_batch_alert_verdict',
      'set_auto_close_enabled_if_provided',
      'set_batch_progress_counts',
      'set_caller_overrides',
      'set_missing_alert_ids',
      'set_missing_alert_ids_on_skip',
      'use_connector_by_feature_if_provided',
      'write_standalone_tags',
      'write_standalone_verdict_note',
    ],
    approvedAdded: ['require_model_configuration', 'fail_missing_agent_id'],
    approvedRewritten: [
      { name: 'set_workflow_variables', changedFields: ['with'] },
      { name: 'set_runtime_config_variables', changedFields: ['with'] },
      { name: 'analysis_enabled', changedFields: ['condition', 'nested step lists'] },
      { name: 'classify_alert_batches', changedFields: ['foreach'] },
      { name: 'build_agent_message', changedFields: ['with'] },
      { name: 'template_alerts_text', changedFields: ['with'] },
      {
        name: 'runAgent_step',
        changedFields: ['aggregate-by', 'connector-id-by-feature', 'plugin-id'],
      },
      { name: 'runPrompt_step', changedFields: ['aggregate-by', 'connector-id-by-feature'] },
      { name: 'normalize_batch_result', changedFields: ['with'] },
      { name: 'apply_verdicts', changedFields: ['foreach'] },
      { name: 'add_no_data_note_to_alert', changedFields: ['with'] },
      { name: 'emit_workflow_output', changedFields: ['with'] },
    ],
  },
];

describe('alert analysis workflow copies', () => {
  it('reports no difference between the original and itself', () => {
    const { yaml } = SECURITY_ALERT_ANALYSIS_WORKFLOW;
    const report = compareWorkflowSteps(yaml, yaml);
    expect({ ...report, identicalCount: undefined }).toEqual({
      removed: [],
      rewritten: [],
      added: [],
      moved: [],
      reordered: [],
      identicalCount: undefined,
    });
  });

  ALERT_ANALYSIS_COPIES.forEach(
    ({ label, getYaml, approvedRemoved, approvedAdded = [], approvedRewritten }) => {
      it(`${label} only removes or rewrites the approved steps of the original`, () => {
        const report = compareWorkflowSteps(SECURITY_ALERT_ANALYSIS_WORKFLOW.yaml, getYaml());
        const message = formatStepParityReport(report);

        expect({ added: [...report.added].sort(), message }).toEqual({
          added: [...approvedAdded].sort(),
          message,
        });
        expect({ moved: report.moved, message }).toEqual({ moved: [], message });
        expect({ reordered: report.reordered, message }).toEqual({ reordered: [], message });
        expect({ removed: [...report.removed].sort(), message }).toEqual({
          removed: [...approvedRemoved].sort(),
          message,
        });
        expect({ rewritten: report.rewritten, message }).toEqual({
          rewritten: approvedRewritten,
          message,
        });
      });
    }
  );
});
