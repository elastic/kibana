/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
  ALERTZERO_COVERAGE_WORKER_WORKFLOW,
  ALERTZERO_RULE_CREATION_WORKFLOW,
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
  ALERTZERO_RULE_TUNING_WORKER_WORKFLOW,
} from '..';
import {
  allSteps,
  describeCloseReports,
  describeReportStep,
  evalGuard,
  INVESTIGATION_ID,
  renderReport,
  renderValue,
  stepNamed,
  stepsOf,
  topLevelSteps,
} from '../worker_reports.test_helpers';
import type { YamlStep } from '../worker_reports.test_helpers';

/**
 * The Rule Tuning and Rule Coverage Workers' reports (`alertzero.reportWorkerOutcome`), rendered
 * the way the engine renders them. The plugin's `shipped_yaml_contract.test.ts` in `server/workers/rule_tuning/`
 * and `server/workers/rule_coverage/` validate the same `with` blocks against the step's
 * real input schema; these tests pin the values each scenario renders.
 */

describe('Rule Tuning and Rule Coverage close reports', () => {
  describeCloseReports({
    closeReports: [
      {
        closeReason: 'other',
        closeStep: 'close_investigation_declined',
        definition: ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_declined',
      },
      // An approved action that failed on a stale target closes as `other`, so the report
      // reads the reason back from the close's output.
      {
        closeReason: '{{ steps.close_investigation_applied.output.metadata.close_reason }}',
        closeStep: 'close_investigation_applied',
        definition: ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_applied',
      },
      {
        closeReason: 'other',
        closeStep: 'close_investigation_dismissed',
        definition: ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_dismissed',
      },
      // The review computes its reason, so its report reads it back from the close's output.
      {
        closeReason: '{{ steps.close_investigation_resolved.output.metadata.close_reason }}',
        closeStep: 'close_investigation_resolved',
        definition: ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_resolved',
      },
      {
        closeReason: 'other',
        closeStep: 'close_investigation_dismissed',
        definition: ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_dismissed',
      },
      {
        closeReason: 'other',
        closeStep: 'close_investigation_declined',
        definition: ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_declined',
      },
      {
        closeReason: 'other',
        closeStep: 'close_investigation_no_rule',
        definition: ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_no_rule',
      },
      {
        closeReason: 'other',
        closeStep: 'close_investigation_retry',
        definition: ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
        reportStep: 'report_investigation_closed_retry',
      },
    ],
    definitions: [
      ALERTZERO_RULE_TUNING_WORKER_WORKFLOW,
      ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
      ALERTZERO_COVERAGE_WORKER_WORKFLOW,
      ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
    ],
  });
});

describe('Rule Tuning and Rule Coverage metadata patches', () => {
  // The flyout shows `metadata.verdict` as a Conclusion section, which the MVP dropped.
  it('write no verdict', () => {
    const writers = [
      ALERTZERO_RULE_TUNING_WORKER_WORKFLOW,
      ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
      ALERTZERO_COVERAGE_WORKER_WORKFLOW,
      ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
    ].flatMap((definition) =>
      allSteps(stepsOf(definition))
        .filter(
          (step) =>
            step.type === 'ai.conversation.metadata.patch' &&
            'verdict' in ((step.with?.updates as Record<string, unknown> | undefined) ?? {})
        )
        .map(({ name }) => `${definition.id}: ${name}`)
    );

    expect(writers).toEqual([]);
  });
});

describe('Rule Tuning outcome reports', () => {
  describe('the sweep (tuning_sweep.yaml)', () => {
    const steps = topLevelSteps(ALERTZERO_RULE_TUNING_WORKER_WORKFLOW.yaml);
    const report = stepNamed(steps, 'report_worker_run_completed');

    describeReportStep(
      steps,
      'report_worker_run_completed',
      'worker_run_completed',
      'emit_failed_result'
    );

    /** A harvest row; the rule's `id@revision` key is its fifth column. */
    const harvestRow = (ruleKey: string): unknown[] => [0, 0, 0, 0, ruleKey];

    const withReadFailure = (context: {
      consts: Record<string, unknown>;
      steps: Record<string, unknown>;
    }): Record<string, unknown> => ({
      ...context,
      steps: {
        ...context.steps,
        resolve_read_failure: {
          output: renderReport(stepNamed(steps, 'resolve_read_failure'), context),
        },
      },
    });

    const sweepContext = ({
      activeReviews = 0,
      eligible = 0,
      harvestFailed = false,
      ineligible = 0,
      lookupFailed = false,
      requested = 0,
      rulesLookupFailed = false,
      rulesTruncated = false,
      screenFailed = false,
    }: {
      activeReviews?: number;
      /** Harvested rules that are still enabled, at the revision their alerts came from. */
      eligible?: number;
      harvestFailed?: boolean;
      /** Harvested rules edited since their alerts. */
      ineligible?: number;
      lookupFailed?: boolean;
      requested?: number;
      rulesLookupFailed?: boolean;
      /** More enabled rules than the lookup's page holds. */
      rulesTruncated?: boolean;
      screenFailed?: boolean;
    }): Record<string, unknown> => {
      const eligibleKeys = Array.from({ length: eligible }, (_, index) => `rule-${index}@1`);
      const ineligibleKeys = Array.from({ length: ineligible }, (_, index) => `stale-${index}@1`);
      const harvested = [...eligibleKeys, ...ineligibleKeys];
      return withReadFailure({
        consts: { no_rows: [] },
        steps: {
          collect_active_rules: { output: { expected: activeReviews } },
          // Skipped after a failed lookup or screen, so it has no output at all.
          ...(rulesLookupFailed || screenFailed
            ? {}
            : {
                harvest_fp_alerts_by_rule: harvestFailed
                  ? { error: { message: 'search_phase_execution_exception' } }
                  : { output: { values: harvested.map(harvestRow) } },
              }),
          list_active_reviews: lookupFailed
            ? { error: { message: 'HTTP 500' } }
            : { output: { results: [] } },
          list_enabled_rules: rulesLookupFailed
            ? { error: { message: 'HTTP 500' } }
            : { output: { data: [] } },
          // Skipped after a failed lookup, so its keys are unset.
          ...(rulesLookupFailed
            ? {}
            : {
                resolve_enabled_rules: {
                  output: {
                    rule_revision_keys: `,${eligibleKeys.join(',')},`,
                    truncated: rulesTruncated,
                  },
                },
              }),
          resolve_fanout_rows: {
            output: { rows: Array.from({ length: requested }, (_, index) => [`rule-${index}`]) },
          },
          screen_rule_fp_rates: screenFailed
            ? { error: { message: 'search_phase_execution_exception' } }
            : { output: { values: [] } },
        },
      });
    };

    it.each([
      ['a failed harvest', { harvestFailed: true }, true],
      ['a failed enabled-rule lookup', { rulesLookupFailed: true }, true],
      ['a failed screen', { screenFailed: true }, true],
      ['a failed active-review lookup', { lookupFailed: true }, false],
      ['reviews requested for noisy rules', { eligible: 3, requested: 2 }, false],
      ['no noisy rule', {}, false],
    ])('ends the sweep as failed after %s', (_scenario, scenario, expected) => {
      expect(evalGuard(stepNamed(steps, 'emit_failed_result'), sweepContext(scenario))).toBe(
        expected
      );
    });

    it('ends the run with a failed workflow output', () => {
      const { type, status } = stepNamed(steps, 'emit_failed_result') as YamlStep & {
        status?: string;
      };

      expect({ type, status }).toEqual({ type: 'workflow.output', status: 'failed' });
    });

    it.each([
      [
        'reviews requested for noisy rules',
        { activeReviews: 1, eligible: 3, requested: 2 },
        {
          candidates_found: 3,
          degraded_reason: 'none',
          items_dispatched: 2,
          items_in_flight: '3',
          lookup_failed: false,
          run_outcome: 'produced',
          source_read_failed: false,
        },
      ],
      [
        'no noisy rule',
        {},
        {
          candidates_found: 0,
          degraded_reason: 'none',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'empty_nothing_found',
          source_read_failed: false,
        },
      ],
      [
        'a failed harvest',
        { harvestFailed: true },
        {
          candidates_found: 0,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'failed_source_unavailable',
          source_read_failed: true,
        },
      ],
      [
        // 15 noisy rules, 3 edited since their alerts, and the fan-out cap of 10:
        // found minus dispatched is exactly what the cap held back.
        'only the rules still eligible for review, of a harvest the cap cut short',
        { eligible: 12, ineligible: 3, requested: 10 },
        {
          candidates_found: 12,
          degraded_reason: 'none',
          items_dispatched: 10,
          items_in_flight: '10',
          lookup_failed: false,
          run_outcome: 'produced',
          source_read_failed: false,
        },
      ],
      [
        // Without the enabled rules the screen and the harvest are skipped.
        'a failed rules lookup, which skips the screen and the harvest',
        { eligible: 3, rulesLookupFailed: true },
        {
          candidates_found: 0,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'failed_source_unavailable',
          source_read_failed: true,
        },
      ],
      [
        'a failed screen, which skips the harvest',
        { eligible: 3, screenFailed: true },
        {
          candidates_found: 0,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'failed_source_unavailable',
          source_read_failed: true,
        },
      ],
      [
        // The first page of enabled rules was full: the rules past it were never
        // screened, so the reviews it did start are only part of the picture.
        'a space with more enabled rules than one lookup page holds',
        { eligible: 2, requested: 2, rulesTruncated: true },
        {
          candidates_found: 2,
          degraded_reason: 'capacity',
          items_dispatched: 2,
          items_in_flight: '2',
          lookup_failed: false,
          run_outcome: 'degraded_partial',
          source_read_failed: false,
        },
      ],
      [
        'a failed in-flight lookup the sweep carried on without',
        { eligible: 2, lookupFailed: true, requested: 2 },
        {
          candidates_found: 2,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 2,
          items_in_flight: '2',
          lookup_failed: true,
          run_outcome: 'produced',
          source_read_failed: false,
        },
      ],
      [
        // The screen drops rules already under review, so the sweep finds nothing new.
        'nothing new to review while reviews are in flight',
        { activeReviews: 2 },
        {
          candidates_found: 0,
          degraded_reason: 'none',
          items_dispatched: 0,
          items_in_flight: '2',
          lookup_failed: false,
          run_outcome: 'empty_nothing_found',
          source_read_failed: false,
        },
      ],
    ])('renders %s', (_scenario, scenario, expected) => {
      expect(renderReport(report, sweepContext(scenario))).toEqual(expected);
    });

    // The sweep starts its reviews without waiting for them and keeps no decision totals,
    // so the report reads none of them.
    it('reads no review decision total', () => {
      expect(JSON.stringify(report.with)).not.toMatch(
        /reviews_approved|reviews_failed|rules_applied|run_reviews/
      );
    });
  });

  describe('the review (tuning_review.yaml)', () => {
    const steps = topLevelSteps(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW.yaml);
    // The manual entry gate ends the run in its `dismissed` and `expired` arms, so each arm
    // reports the review itself, right before the step that stops the run.
    const entryArm = (match: string): YamlStep[] =>
      stepNamed(stepNamed(steps, 'entry_gate').steps ?? [], 'entry_decision').cases?.find(
        (entryCase) => entryCase.match === match
      )?.steps ?? [];
    const declinedArm = entryArm('dismissed');
    const undecidedArm = entryArm('expired');
    const declinedReport = stepNamed(declinedArm, 'report_review_completed_declined');
    const undecidedReport = stepNamed(undecidedArm, 'report_review_completed_undecided');
    const report = stepNamed(steps, 'report_review_completed');

    describeReportStep(
      declinedArm,
      'report_review_completed_declined',
      'rule_tuning_review_completed',
      'stop_declined'
    );
    describeReportStep(
      undecidedArm,
      'report_review_completed_undecided',
      'rule_tuning_review_completed',
      'stop_expired'
    );
    describeReportStep(
      steps,
      'report_review_completed',
      'rule_tuning_review_completed',
      'emit_result'
    );

    it('reports a declined or unanswered entry gate unconditionally inside its own arm', () => {
      expect([evalGuard(declinedReport, {}), evalGuard(undecidedReport, {})]).toEqual([true, true]);
    });

    it.each([
      ['a declined review', () => declinedReport, 'declined'],
      ['an unanswered entry gate', () => undecidedReport, 'undecided'],
    ])('renders %s', (_label, getReport, entryGate) => {
      expect(
        renderReport(getReport(), {
          steps: {
            find_or_create_investigation: {
              output: { investigationConversationId: INVESTIGATION_ID },
            },
            fetch_rule: {
              output: {
                enabled: true,
                immutable: true,
                rule_source: { type: 'external' },
                type: 'eql',
              },
            },
          },
        })
      ).toEqual({
        applied: false,
        backtest_ran: false,
        backtest_reduced_alerts: false,
        change_type: 'none',
        confidence: 'none',
        decision: 'none',
        dismiss_reason: 'none',
        entry_gate: entryGate,
        investigation_id: INVESTIGATION_ID,
        rule_source: 'prebuilt',
        rule_type: 'eql',
        rule_unavailable: false,
      });
    });

    const reviewContext = ({
      changeType = 'query',
      confidence = 'high',
      decision,
      dismissReason,
      entryDecision,
      entryStatus,
      previews = { current: 12, proposed: 3 },
      proposalStatus = 'succeeded',
      rule = { immutable: false, rule_source: { type: 'internal' }, type: 'query' },
      ruleAvailable = true,
      ruleChanged = true,
    }: {
      changeType?: string;
      confidence?: string;
      decision?: 'approved' | 'dismissed';
      /** The reason `read_dismissed_proposal` read. Absent when the read failed. */
      dismissReason?: string;
      entryDecision?: 'approved' | 'dismissed';
      entryStatus?: string;
      previews?: { current: number; proposed: number } | null;
      proposalStatus?: string;
      rule?: Record<string, unknown>;
      ruleAvailable?: boolean;
      /** Whether the re-read rule has a newer revision than the one the review read. */
      ruleChanged?: boolean;
    }): Record<string, unknown> => {
      const knownArm = ['query', 'risk_score', 'exception', 'threshold', 'schedule'].includes(
        changeType
      )
        ? `propose_${changeType}`
        : 'propose_manual';
      const applied = decision === 'approved' && knownArm !== 'propose_manual';
      const context: { steps: Record<string, unknown> } = {
        steps: {
          ...(ruleAvailable
            ? {
                find_or_create_investigation: {
                  output: { investigationConversationId: INVESTIGATION_ID },
                },
                diagnose_rule: {
                  output: { structured_output: { change_type: changeType, confidence } },
                },
                fetch_rule: { output: { ...rule, enabled: true, revision: 1 } },
                ...(applied
                  ? {
                      refetch_rule: {
                        output: { id: 'rule-so-id', revision: ruleChanged ? 2 : 1 },
                      },
                    }
                  : {}),
                [knownArm]: { output: { decision, status: proposalStatus } },
                record_preview_outcome: {
                  output: previews
                    ? {
                        current_alert_count: previews.current,
                        current_succeeded: true,
                        proposed_alert_count: previews.proposed,
                        proposed_succeeded: true,
                      }
                    : {
                        current_alert_count: -1,
                        current_succeeded: false,
                        proposed_alert_count: -1,
                        proposed_succeeded: false,
                      },
                },
                record_proposal_action_decision: {
                  output: {
                    applied,
                    approved: decision === 'approved',
                    dismissed: decision === 'dismissed',
                  },
                },
                ...(dismissReason
                  ? { read_dismissed_proposal: { output: { dismissReason } } }
                  : {}),
              }
            : { fetch_rule: { error: { message: 'HTTP 404: rule not found' } } }),
          ...(entryStatus
            ? { propose_entry: { output: { decision: entryDecision, status: entryStatus } } }
            : {}),
        },
      };
      // The review computes whether the change landed in its own step before it reports.
      return {
        steps: {
          ...context.steps,
          resolve_applied: { output: renderReport(stepNamed(steps, 'resolve_applied'), context) },
        },
      };
    };

    it.each([
      [
        'an applied query change at assisted autonomy',
        { decision: 'approved' as const },
        {
          applied: true,
          approved_not_applied: false,
          backtest_ran: true,
          backtest_reduced_alerts: true,
          change_type: 'query',
          confidence: 'high',
          decision: 'approved',
          dismiss_reason: 'none',
          entry_gate: 'skipped',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          rule_type: 'query',
          rule_unavailable: false,
        },
      ],
      [
        'a dismissed exception after an approved entry gate, with a failed backtest',
        {
          changeType: 'exception',
          confidence: 'medium',
          decision: 'dismissed' as const,
          dismissReason: 'duplicate',
          entryDecision: 'approved' as const,
          entryStatus: 'no_action',
          previews: null,
          proposalStatus: 'no_action',
        },
        {
          applied: false,
          approved_not_applied: false,
          backtest_ran: false,
          backtest_reduced_alerts: false,
          change_type: 'exception',
          confidence: 'medium',
          decision: 'dismissed',
          dismiss_reason: 'duplicate',
          entry_gate: 'approved',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          rule_type: 'query',
          rule_unavailable: false,
        },
      ],
      [
        'a change type the arms do not name, which the manual arm takes',
        { changeType: 'disable_rule', confidence: 'certain', decision: 'approved' as const },
        {
          applied: false,
          approved_not_applied: false,
          backtest_ran: true,
          backtest_reduced_alerts: true,
          change_type: 'manual',
          confidence: 'none',
          decision: 'approved',
          dismiss_reason: 'none',
          entry_gate: 'skipped',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          rule_type: 'query',
          rule_unavailable: false,
        },
      ],
      [
        'a proposal nobody decided after an approved entry gate',
        {
          changeType: 'risk_score',
          entryDecision: 'approved' as const,
          entryStatus: 'no_action',
          previews: { current: 3, proposed: 3 },
          proposalStatus: 'expired',
        },
        {
          applied: false,
          approved_not_applied: false,
          backtest_ran: true,
          backtest_reduced_alerts: false,
          change_type: 'risk_score',
          confidence: 'high',
          decision: 'undecided',
          dismiss_reason: 'none',
          entry_gate: 'approved',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          rule_type: 'query',
          rule_unavailable: false,
        },
      ],
      [
        'a rule that could not be read',
        { ruleAvailable: false },
        {
          applied: false,
          approved_not_applied: false,
          backtest_ran: false,
          backtest_reduced_alerts: false,
          change_type: 'none',
          confidence: 'none',
          decision: 'none',
          dismiss_reason: 'none',
          entry_gate: 'skipped',
          investigation_id: '',
          rule_source: '',
          rule_type: '',
          rule_unavailable: true,
        },
      ],
      [
        'an approved query change whose rule did not change, which did not land',
        { decision: 'approved' as const, ruleChanged: false },
        {
          applied: false,
          approved_not_applied: true,
          backtest_ran: true,
          backtest_reduced_alerts: true,
          change_type: 'query',
          confidence: 'high',
          decision: 'approved',
          dismiss_reason: 'none',
          entry_gate: 'skipped',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          rule_type: 'query',
          rule_unavailable: false,
        },
      ],
      [
        // An added exception item leaves the rule's revision alone.
        'an approved exception, which lands without a new rule revision',
        { changeType: 'exception', decision: 'approved' as const, ruleChanged: false },
        {
          applied: true,
          approved_not_applied: false,
          backtest_ran: true,
          backtest_reduced_alerts: true,
          change_type: 'exception',
          confidence: 'high',
          decision: 'approved',
          dismiss_reason: 'none',
          entry_gate: 'skipped',
          investigation_id: INVESTIGATION_ID,
          rule_source: 'custom',
          rule_type: 'query',
          rule_unavailable: false,
        },
      ],
    ])('renders %s', (_scenario, scenario, expected) => {
      expect(renderReport(report, reviewContext(scenario))).toEqual(expected);
    });

    // The step maps the type to the event's vocabulary (`to_detection_rule_type.ts`).
    it.each([['machine_learning'], ['saved_query'], ['threat_match'], ['a_type_added_later']])(
      "passes a %s rule's own type through",
      (type) => {
        expect(
          renderReport(report, reviewContext({ decision: 'approved', rule: { type } }))
        ).toEqual(expect.objectContaining({ rule_type: type }));
      }
    );

    it.each([
      [
        'an external rule source',
        { rule_source: { is_customized: true, type: 'external' } },
        'prebuilt',
      ],
      ['an immutable rule', { immutable: true }, 'prebuilt'],
      [
        'an internal rule source',
        { immutable: false, rule_source: { type: 'internal' } },
        'custom',
      ],
    ])('reports %s as rule_source %s', (_label, rule, ruleSource) => {
      expect(
        renderReport(
          report,
          reviewContext({ decision: 'approved', rule: { ...rule, type: 'query' } })
        )
      ).toEqual(expect.objectContaining({ rule_source: ruleSource }));
    });

    it('sends no text the model wrote', () => {
      expect(JSON.stringify(report.with)).not.toMatch(
        /summary|fp_pattern|reasoning|proposed_query|title/
      );
    });
  });
});

describe('Rule Coverage outcome reports', () => {
  describe('the sweep (coverage_sweep.yaml)', () => {
    const steps = topLevelSteps(ALERTZERO_COVERAGE_WORKER_WORKFLOW.yaml);
    const report = stepNamed(steps, 'report_worker_run_completed');

    describeReportStep(
      steps,
      'report_worker_run_completed',
      'worker_run_completed',
      'emit_search_failure'
    );

    // A failed dependency check ends the run before `report_worker_run_completed`, so the
    // blocked run is reported on its own, right before the run fails.
    describeReportStep(
      steps,
      'report_worker_blocked',
      'worker_run_completed',
      'fail_context_engine_unavailable'
    );

    it.each([
      [
        'Context Engine is unavailable',
        { check_context_engine: { error: { message: 'HTTP 404' } } },
        true,
      ],
      ['AlertZero is unavailable', { check_alertzero: { error: { message: 'HTTP 503' } } }, true],
      [
        'both checks pass',
        { check_context_engine: { output: {} }, check_alertzero: { output: {} } },
        false,
      ],
    ])('reports a blocked run when %s: %s', (_case, checks, reported) => {
      expect(evalGuard(stepNamed(steps, 'report_worker_blocked'), { steps: checks })).toBe(
        reported
      );
    });

    const MAX_OPEN_CHECKS = 100;
    const BATCH_SIZE = 5;

    // The search step as it looks after a run: its error, or its hits. The sweep's own
    // `resolve_search_error_type` and `resolve_search_unreadable` expressions turn an error
    // into the `unreadable` flag.
    const searchSteps = (pending: number, searchError?: string): Record<string, unknown> => {
      const search = searchError
        ? { error: { message: searchError } }
        : { output: { hits: { hits: [], total: { value: pending } } } };
      const type = renderValue(stepNamed(steps, 'resolve_search_error_type').with?.type, {
        steps: { search_pending_indicators: search },
      });
      const resolved = {
        search_pending_indicators: search,
        resolve_search_error_type: { output: { type } },
      };
      const unreadable = renderValue(
        stepNamed(steps, 'resolve_search_unreadable').with?.unreadable,
        { steps: resolved }
      );

      return { ...resolved, resolve_search_unreadable: { output: { unreadable } } };
    };

    const sweepContext = ({
      inFlight = 0,
      lookupFailed = false,
      pending = 0,
      searchError,
      started = 0,
    }: {
      inFlight?: number;
      lookupFailed?: boolean;
      pending?: number;
      searchError?: string;
      started?: number;
    }): Record<string, unknown> => ({
      consts: { no_rows: [] },
      steps: {
        collect_active_indicators: { output: { count: inFlight } },
        list_active_reviews: lookupFailed
          ? { error: { message: 'HTTP 500' } }
          : { output: { results: [] } },
        resolve_batch_size: { output: { size: BATCH_SIZE } },
        resolve_dispatch_batch: {
          output: {
            indicators: Array.from({ length: started }, (_, index) => ({ _id: `ki-${index}` })),
          },
        },
        resolve_free_slots: { output: { free: Math.max(MAX_OPEN_CHECKS - inFlight, 0) } },
        ...searchSteps(pending, searchError),
      },
    });

    it.each([
      [
        'reviews started',
        { inFlight: 2, pending: 9, started: 5 },
        {
          candidates_found: 9,
          degraded_reason: 'none',
          items_dispatched: 5,
          items_in_flight: '7',
          lookup_failed: false,
          run_outcome: 'produced',
          source_read_failed: false,
        },
      ],
      [
        'an empty queue',
        {},
        {
          candidates_found: 0,
          degraded_reason: 'none',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'empty_nothing_pending',
          source_read_failed: false,
        },
      ],
      [
        // A plain batch-size cut: slots were free, the batch was just smaller than the queue.
        'a batch of a longer queue, with slots to spare',
        { pending: 9, started: 5 },
        {
          candidates_found: 9,
          degraded_reason: 'none',
          items_dispatched: 5,
          items_in_flight: '5',
          lookup_failed: false,
          run_outcome: 'produced',
          source_read_failed: false,
        },
      ],
      [
        'a batch the open-review ceiling cut short',
        { inFlight: 98, pending: 9, started: 2 },
        {
          candidates_found: 9,
          degraded_reason: 'capacity',
          items_dispatched: 2,
          items_in_flight: '100',
          lookup_failed: false,
          run_outcome: 'degraded_partial',
          source_read_failed: false,
        },
      ],
      [
        'a pending queue with no free slot',
        { inFlight: 100, pending: 4 },
        {
          candidates_found: 4,
          degraded_reason: 'capacity',
          items_dispatched: 0,
          items_in_flight: '100',
          lookup_failed: false,
          run_outcome: 'empty_at_capacity',
          source_read_failed: false,
        },
      ],
      [
        'a missing gaps index, as an empty queue',
        { searchError: 'index_not_found_exception' },
        {
          candidates_found: 0,
          degraded_reason: 'none',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'empty_nothing_pending',
          source_read_failed: false,
        },
      ],
      [
        'a closed gaps index, as a failed search',
        { searchError: 'index_closed_exception' },
        {
          candidates_found: 0,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'failed_source_unavailable',
          source_read_failed: true,
        },
      ],
      [
        'a failed search',
        { searchError: 'search_phase_execution_exception' },
        {
          candidates_found: 0,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 0,
          items_in_flight: '0',
          lookup_failed: false,
          run_outcome: 'failed_source_unavailable',
          source_read_failed: true,
        },
      ],
      [
        'a failed active-review lookup the sweep carried on without',
        { lookupFailed: true, pending: 3, started: 3 },
        {
          candidates_found: 3,
          degraded_reason: 'dependency_unavailable',
          items_dispatched: 3,
          items_in_flight: '3',
          lookup_failed: true,
          run_outcome: 'produced',
          source_read_failed: false,
        },
      ],
    ])('renders %s', (_scenario, scenario, expected) => {
      expect(renderReport(report, sweepContext(scenario))).toEqual(expected);
    });
  });

  describe('the review (coverage_review.yaml)', () => {
    const steps = topLevelSteps(ALERTZERO_COVERAGE_REVIEW_WORKFLOW.yaml);
    const report = stepNamed(steps, 'report_review_completed');
    // As in tuning, the manual entry gate ends the run in its `dismissed` and `expired` arms.
    const entryArm = (match: string): YamlStep[] =>
      stepNamed(stepNamed(steps, 'entry_gate').steps ?? [], 'entry_decision').cases?.find(
        (entryCase) => entryCase.match === match
      )?.steps ?? [];
    const declinedArm = entryArm('dismissed');
    const undecidedArm = entryArm('expired');

    describeReportStep(
      steps,
      'report_review_completed',
      'rule_coverage_review_completed',
      'emit_failure'
    );
    describeReportStep(
      declinedArm,
      'report_review_completed_declined',
      'rule_coverage_review_completed',
      'stop_declined'
    );
    describeReportStep(
      undecidedArm,
      'report_review_completed_undecided',
      'rule_coverage_review_completed',
      'stop_expired'
    );

    it.each([
      [
        'a declined review',
        () => stepNamed(declinedArm, 'report_review_completed_declined'),
        { mark_declined: { output: { result: 'updated' } } },
        { entry_gate: 'declined', ki_processed: true },
      ],
      [
        'an unanswered entry gate',
        () => stepNamed(undecidedArm, 'report_review_completed_undecided'),
        {},
        { entry_gate: 'undecided' },
      ],
    ])('renders %s, which ends the review before the check', (_label, getReport, outputs, gate) => {
      expect(
        renderReport(getReport(), {
          steps: {
            find_or_create_investigation: {
              output: { investigationConversationId: INVESTIGATION_ID },
            },
            ...outputs,
          },
        })
      ).toEqual({
        decision: 'none',
        dismiss_reason: 'none',
        investigation_id: INVESTIGATION_ID,
        proposal_kind: 'none',
        verdict: 'none',
        ...gate,
      });
    });

    const NOTHING_HAPPENED = {
      applied: false,
      approved_not_applied: false,
      check_failed: false,
      creation_failed: false,
      creation_skipped: false,
      entry_gate: 'skipped',
      investigation_id: INVESTIGATION_ID,
      ki_processed: false,
      rule_created: false,
      rule_source: '',
      rule_type: '',
    };

    const reviewContext = (
      verdict: string | undefined,
      stepOutputs: Record<string, unknown>
    ): Record<string, unknown> => ({
      steps: {
        coverage_check: { output: { structured_output: { verdict } } },
        find_or_create_investigation: verdict
          ? { output: { investigationConversationId: INVESTIGATION_ID } }
          : {},
        ...stepOutputs,
      },
    });

    it.each([
      [
        'an approved enable that landed',
        reviewContext('covered_disabled', {
          mark_processed: { output: { result: 'updated' } },
          propose_enable: { output: { decision: 'approved', status: 'succeeded' } },
          resolve_rule: {
            output: {
              enabled: false,
              id: 'rule-so-id',
              immutable: false,
              rule_source: { type: 'internal' },
              type: 'new_terms',
            },
          },
          record_decision: { output: { applied: true, approved: true, dismissed: false } },
          refetch_rule: { output: { enabled: true, id: 'rule-so-id', type: 'new_terms' } },
          resolve_outcome: {
            output: { enable_approved_not_applied: false, install_approved_not_applied: false },
          },
        }),
        {
          ...NOTHING_HAPPENED,
          applied: true,
          decision: 'approved',
          dismiss_reason: 'none',
          ki_processed: true,
          proposal_kind: 'enable_rule',
          rule_source: 'custom',
          rule_type: 'new_terms',
          verdict: 'covered_disabled',
        },
      ],
      [
        'an approved install that did not land',
        reviewContext('prebuilt_available', {
          propose_install: { output: { decision: 'approved', status: 'succeeded' } },
          record_decision: { output: { applied: true, approved: true, dismissed: false } },
          refetch_rule: { error: { message: 'HTTP 404: not found' } },
          resolve_outcome: {
            output: { enable_approved_not_applied: false, install_approved_not_applied: true },
          },
        }),
        {
          ...NOTHING_HAPPENED,
          approved_not_applied: true,
          decision: 'approved',
          dismiss_reason: 'none',
          proposal_kind: 'install_prebuilt_rule',
          rule_source: 'prebuilt',
          verdict: 'prebuilt_available',
        },
      ],
      [
        'a created rule',
        reviewContext('no_coverage', {
          mark_processed: { output: { result: 'updated' } },
          record_decision: { output: { applied: false, approved: true, dismissed: false } },
          run_rule_creation: {
            output: { created: true, decision: 'approved', reviewed: true, skip_reason: '' },
          },
        }),
        {
          ...NOTHING_HAPPENED,
          decision: 'approved',
          dismiss_reason: 'none',
          ki_processed: true,
          proposal_kind: 'create_rule',
          rule_created: true,
          rule_source: 'custom',
          rule_type: 'esql',
          verdict: 'no_coverage',
        },
      ],
      [
        'a rule creation that proposed nothing',
        reviewContext('no_coverage', {
          record_decision: { output: { applied: false, approved: false, dismissed: false } },
          run_rule_creation: {
            output: {
              created: false,
              decision: '',
              reviewed: false,
              skip_reason: 'No data source covers the technique.',
            },
          },
        }),
        {
          ...NOTHING_HAPPENED,
          creation_skipped: true,
          decision: 'none',
          dismiss_reason: 'none',
          proposal_kind: 'none',
          verdict: 'no_coverage',
        },
      ],
      [
        'a failed rule creation',
        reviewContext('no_coverage', {
          record_decision: { output: { applied: false, approved: false, dismissed: false } },
          run_rule_creation: { error: { message: 'child failed' } },
        }),
        {
          ...NOTHING_HAPPENED,
          creation_failed: true,
          decision: 'none',
          dismiss_reason: 'none',
          proposal_kind: 'none',
          verdict: 'no_coverage',
        },
      ],
      [
        'a dismissed confirmation after an approved entry gate',
        reviewContext('covered_enabled', {
          propose_confirm: { output: { decision: 'dismissed', status: 'no_action' } },
          propose_entry: { output: { decision: 'approved', status: 'no_action' } },
          read_dismissed_proposal: { output: { dismissReason: 'risk_accepted' } },
          record_decision: { output: { applied: false, approved: false, dismissed: true } },
          resolve_rule: {
            output: {
              enabled: true,
              id: 'rule-so-id',
              immutable: true,
              rule_source: { is_customized: false, type: 'external' },
              type: 'machine_learning',
            },
          },
        }),
        {
          ...NOTHING_HAPPENED,
          decision: 'dismissed',
          dismiss_reason: 'risk_accepted',
          entry_gate: 'approved',
          proposal_kind: 'confirm_coverage',
          rule_source: 'prebuilt',
          // The rule's own type; the step maps it to `ml`.
          rule_type: 'machine_learning',
          verdict: 'covered_enabled',
        },
      ],
      [
        'a manual follow-up nobody decided',
        reviewContext('covered_disabled', {
          record_decision: { output: { applied: false, approved: false, dismissed: false } },
          report_unresolved_rule: { output: { status: 'expired' } },
        }),
        {
          ...NOTHING_HAPPENED,
          decision: 'undecided',
          dismiss_reason: 'none',
          proposal_kind: 'manual_follow_up',
          verdict: 'covered_disabled',
        },
      ],
      [
        'a verdict outside the vocabulary',
        reviewContext('partially_covered', {
          record_decision: { output: { applied: false, approved: true, dismissed: false } },
          report_unknown_verdict: { output: { decision: 'approved', status: 'no_action' } },
        }),
        {
          ...NOTHING_HAPPENED,
          decision: 'approved',
          dismiss_reason: 'none',
          proposal_kind: 'manual_follow_up',
          verdict: 'none',
        },
      ],
      [
        'a check that returned no verdict',
        reviewContext(undefined, {
          record_decision: { output: { applied: false, approved: false, dismissed: false } },
        }),
        {
          ...NOTHING_HAPPENED,
          check_failed: true,
          decision: 'none',
          dismiss_reason: 'none',
          investigation_id: '',
          proposal_kind: 'none',
          verdict: 'none',
        },
      ],
    ])('renders %s', (_scenario, context, expected) => {
      expect(renderReport(report, context)).toEqual(expected);
    });

    it('sends the free-text outputs only as flags', () => {
      expect(JSON.stringify(report.with)).not.toMatch(
        /check_error|creation_error|rule_name|rationale|\{\{ steps\.run_rule_creation\.output\.skip_reason \}\}/
      );
    });
  });
});

describe('Rule Tuning and Rule Coverage dismiss reasons', () => {
  const PROPOSAL_ID = '7d2b9c1e-4f3a-4e5b-9c8d-1a2b3c4d5e6f';

  describe.each([
    {
      decisionStep: 'record_proposal_action_decision',
      definition: ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW,
      label: 'tuning_review.yaml',
      // The step that makes each kind of proposal, and the output that names its id.
      proposers: [
        ['propose_query', 'proposalId'],
        ['propose_risk_score', 'proposalId'],
        ['propose_exception', 'proposalId'],
        ['propose_threshold', 'proposalId'],
        ['propose_schedule', 'proposalId'],
        ['propose_manual', 'proposalId'],
      ],
    },
    {
      decisionStep: 'record_decision',
      definition: ALERTZERO_COVERAGE_REVIEW_WORKFLOW,
      label: 'coverage_review.yaml',
      proposers: [
        ['propose_enable', 'proposalId'],
        ['propose_install', 'proposalId'],
        ['propose_confirm', 'proposalId'],
        ['report_unresolved_rule', 'proposalId'],
        ['report_unconfirmed_rule', 'proposalId'],
        ['report_missing_version', 'proposalId'],
        ['report_unknown_verdict', 'proposalId'],
        ['run_rule_creation', 'proposal_id'],
      ],
    },
  ])('$label', ({ decisionStep, definition, proposers }) => {
    const steps = topLevelSteps(definition.yaml);
    const read = stepNamed(steps, 'read_dismissed_proposal');
    const report = stepNamed(steps, 'report_review_completed');
    const names = steps.map(({ name }) => name);

    it.each(proposers)('takes the proposal id from %s', (proposer, idOutput) => {
      expect(
        renderReport(stepNamed(steps, decisionStep), {
          steps: { [proposer]: { output: { [idOutput]: PROPOSAL_ID } } },
        }).proposal_id
      ).toBe(PROPOSAL_ID);
    });

    it('reads the proposal by that id, after the decision and before the report', () => {
      expect(read.type).toBe('proposals.getProposal');
      expect(read.with?.proposalId).toBe(`{{ steps.${decisionStep}.output.proposal_id }}`);
      expect(names.indexOf(decisionStep)).toBeLessThan(names.indexOf('read_dismissed_proposal'));
      expect(names.indexOf('read_dismissed_proposal')).toBeLessThan(
        names.indexOf('report_review_completed')
      );
    });

    it('retries the read, then lets the review go on without it', () => {
      expect(read['on-failure']).toEqual({
        retry: { 'max-attempts': 3, delay: '5s' },
        continue: true,
      });
    });

    it.each([
      [true, true],
      [false, false],
    ])('reads the proposal when dismissed is %s: %s', (dismissed, reads) => {
      expect(evalGuard(read, { steps: { [decisionStep]: { output: { dismissed } } } })).toBe(reads);
    });

    it.each([
      [
        'a dismissal',
        true,
        { output: { dismissReason: 'handled_elsewhere' } },
        'handled_elsewhere',
      ],
      [
        'a dismissal whose proposal could not be read',
        true,
        { error: { message: 'HTTP 503' } },
        'unknown',
      ],
      ['a dismissal whose proposal has no reason', true, { output: {} }, 'unknown'],
      ['no dismissal', false, undefined, 'none'],
    ])('reports %s as %s', (_label, dismissed, readResult, expected) => {
      expect(
        renderReport(report, {
          steps: {
            [decisionStep]: { output: { dismissed } },
            ...(readResult ? { read_dismissed_proposal: readResult } : {}),
          },
        }).dismiss_reason
      ).toBe(expected);
    });

    it('sends no rationale the analyst wrote', () => {
      expect(JSON.stringify(report.with)).not.toContain('rationale');
    });
  });

  it("the rule-creation run returns its proposal's id", () => {
    const emit = stepNamed(topLevelSteps(ALERTZERO_RULE_CREATION_WORKFLOW.yaml), 'emit_result');

    expect(
      renderReport(emit, {
        steps: { propose_creation: { output: { proposalId: PROPOSAL_ID } } },
      }).proposal_id
    ).toBe(PROPOSAL_ID);
  });
});
