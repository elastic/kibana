/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { MAX_TITLE_LENGTH } from '@kbn/proposals-common';
import type { RuleCoverageWorkerExtras, RuleTuningWorkerExtras } from '@kbn/alertzero-common';
import {
  ALERTZERO_FIND_OR_CREATE_INVESTIGATION_URL,
  ALERTZERO_WATCH_URL_TEMPLATE,
  API_VERSIONS,
  SYSTEM_SECURITY_WATCH_DETECTION_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
} from '@kbn/alertzero-common';
import {
  AI_INDEX_API_VERSION,
  AI_INDEX_BY_ID_PATH,
} from '@kbn/context-engine-plugin/common/constants';
import type { WorkflowYaml } from '@kbn/workflows';
import { createWorkflowLiquidEngine } from '@kbn/workflows';
import { convertJsonSchemaToZod } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import {
  getManagedWorkflowDefinition,
  ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID,
  ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
  ALERTZERO_ACTION_ADD_RULE_EXCEPTION_WORKFLOW_ID,
  ALERTZERO_ACTION_EDIT_RULE_WORKFLOW_ID,
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_RULE_CREATION_WORKFLOW_ID,
  ALERTZERO_RULE_PREVIEW_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID,
  ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID,
  ALERTZERO_WORKER_DETECTION_RULE_TUNING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { projectSkillsFromDefinition } from '../services/utils';
import { workerRegistry } from './worker_registry';

const DETECTION_WORKFLOW_IDS = [
  ALERTZERO_WORKER_DETECTION_RULE_TUNING_WORKFLOW_ID,
  ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
  ALERTZERO_RULE_CREATION_WORKFLOW_ID,
  ALERTZERO_RULE_PREVIEW_WORKFLOW_ID,
  ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
  ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID,
];

const getManagedYaml = (workflowId: string): string => {
  const definition = getManagedWorkflowDefinition(workflowId);
  if (!definition) throw new Error(`Missing managed workflow definition for "${workflowId}"`);
  if ('yaml' in definition && definition.yaml) return definition.yaml;
  if ('yamlTemplate' in definition && definition.yamlTemplate) {
    const registration = workerRegistry.get(workflowId);
    if (!registration) throw new Error(`Worker "${workflowId}" is not registered`);
    return definition.yamlTemplate(registration.settings.createDefaultValues());
  }
  throw new Error(`Managed workflow definition "${workflowId}" has no YAML source`);
};

const renderRuleTuningWorker = (extras: RuleTuningWorkerExtras): string => {
  const definition = getManagedWorkflowDefinition(
    ALERTZERO_WORKER_DETECTION_RULE_TUNING_WORKFLOW_ID
  );
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error('Rule Tuning worker definition has no YAML template');
  }
  return definition.yamlTemplate({
    settingsVersion: 1,
    autonomyLevel: 'assisted',
    scheduleInterval: '6h',
    extras,
  });
};

const renderRuleCoverageWorker = (extras: RuleCoverageWorkerExtras): string => {
  const definition = getManagedWorkflowDefinition(
    ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID
  );
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error('Rule Coverage worker definition has no YAML template');
  }
  return definition.yamlTemplate({
    settingsVersion: 1,
    autonomyLevel: 'assisted',
    scheduleInterval: '6h',
    extras,
  });
};

const resolveExpression = (expression: unknown, context: Record<string, unknown>): unknown =>
  createWorkflowLiquidEngine().evalValueSync(
    String(expression)
      .trim()
      .replace(/^\$?\{\{/, '')
      .replace(/\}\}$/, '')
      .trim(),
    context
  );

interface NestedStep {
  name: string;
  type: string;
  status?: string;
  if?: string;
  condition?: string;
  expression?: string;
  with?: Record<string, unknown>;
  steps?: NestedStep[];
  else?: NestedStep[];
  cases?: Array<{ match: string | number | boolean; steps: NestedStep[] }>;
  default?: NestedStep[];
  'on-failure'?: Record<string, unknown>;
}

const flattenSteps = (steps: NestedStep[]): NestedStep[] =>
  steps.flatMap((step) => [
    step,
    ...flattenSteps(step.steps ?? []),
    ...flattenSteps(step.else ?? []),
    ...(step.cases ?? []).flatMap((switchCase) => flattenSteps(switchCase.steps)),
    ...flattenSteps(step.default ?? []),
  ]);

describe('detection rule workflows', () => {
  describe('rule tuning worker', () => {
    const worker = parse(
      getManagedYaml(ALERTZERO_WORKER_DETECTION_RULE_TUNING_WORKFLOW_ID)
    ) as WorkflowYaml;

    it('schedules the per-space sweep every two hours and keeps manual runs available', () => {
      const triggers = worker.triggers as unknown as Array<{
        type: string;
        with?: Record<string, unknown>;
      }>;

      expect(triggers.map(({ type }) => type)).toEqual(['scheduled', 'manual']);
      expect(triggers[0].with).toEqual({ every: '2h' });
    });

    // Async because the sweep joins on its review gates and can park for 72h;
    // a sync call would park this worker run and stack scheduled runs behind it.
    it('dispatches the tuning sweep asynchronously', () => {
      const calls = flattenSteps(worker.steps as unknown as NestedStep[]).filter(({ type }) =>
        ['workflow.execute', 'workflow.executeAsync'].includes(String(type))
      );

      expect(calls.map(({ name, type }) => [name, type])).toEqual([
        ['run_rule_tuning', 'workflow.executeAsync'],
      ]);
      expect(calls[0].with?.['workflow-id']).toBe(ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID);
      expect(calls[0].with?.inputs).toEqual({
        autonomy_level: '{{ consts.worker_settings.autonomy }}',
        analysis_window_days: '${{ consts.worker_settings.extras.analysisWindowDays }}',
        min_fp_count: '${{ consts.worker_settings.extras.fpCountThreshold }}',
        min_fp_rate_pct: '${{ consts.worker_settings.extras.fpRateThresholdPct }}',
      });
    });

    // The sweep's own consts are fallbacks for a manual run, so a saved setting only
    // takes effect if the wrapper renders it into the dispatch inputs.
    it('forwards the saved analysis window and both FP thresholds to the sweep', () => {
      const saved = { analysisWindowDays: 21, fpCountThreshold: 4, fpRateThresholdPct: 80 };
      const rendered = parse(renderRuleTuningWorker(saved)) as WorkflowYaml;
      const [dispatch] = flattenSteps(rendered.steps as unknown as NestedStep[]);

      // consts.worker_settings is the single place the saved values are rendered into...
      expect((rendered.consts as Record<string, Record<string, unknown>>).worker_settings).toEqual({
        settingsVersion: 1,
        autonomy: 'assisted',
        scheduleInterval: '6h',
        extras: saved,
      });

      // ...and every sweep input is an expression over it. Evaluating them the way the engine
      // does catches a mistyped consts path or a `{{ }}` that would stringify a number, which
      // matching the literal expression text would let through.
      const engine = createWorkflowLiquidEngine();
      const resolve = (expression: unknown) =>
        engine.evalValueSync(
          String(expression)
            .trim()
            .replace(/^\$?\{\{/, '')
            .replace(/\}\}$/, '')
            .trim(),
          { consts: rendered.consts }
        );
      const inputs = dispatch.with?.inputs as Record<string, unknown>;

      expect(resolve(inputs.autonomy_level)).toBe('assisted');
      expect(resolve(inputs.analysis_window_days)).toBe(21);
      expect(resolve(inputs.min_fp_count)).toBe(4);
      expect(resolve(inputs.min_fp_rate_pct)).toBe(80);
      // `${{ }}` keeps the number type the sweep's integer inputs require; `{{ }}` would not.
      for (const key of ['analysis_window_days', 'min_fp_count', 'min_fp_rate_pct']) {
        expect(inputs[key]).toMatch(/^\$\{\{/);
      }
    });
  });

  describe('rule coverage worker', () => {
    const worker = parse(
      getManagedYaml(ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID)
    ) as WorkflowYaml;

    it('schedules the per-space sweep every hour and keeps manual runs available', () => {
      const triggers = worker.triggers as unknown as Array<{
        type: string;
        with?: Record<string, unknown>;
      }>;

      expect(triggers.map(({ type }) => type)).toEqual(['scheduled', 'manual']);
      expect(triggers[0].with).toEqual({ every: '1h' });
    });

    // Sync, unlike Rule Tuning: the coverage sweep starts its reviews detached and
    // returns in seconds, so waiting on it lets this run carry the sweep's result.
    it('dispatches the coverage sweep synchronously', () => {
      const calls = flattenSteps(worker.steps as unknown as NestedStep[]).filter(({ type }) =>
        ['workflow.execute', 'workflow.executeAsync'].includes(String(type))
      );

      expect(calls.map(({ name, type }) => [name, type])).toEqual([
        ['run_rule_coverage', 'workflow.execute'],
      ]);
      expect(calls[0].with?.['workflow-id']).toBe(ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID);
      expect(calls[0].with?.inputs).toEqual({
        autonomy_level: '{{ consts.worker_settings.autonomy }}',
        lookback_days: '${{ consts.worker_settings.extras.lookbackDays }}',
        batch_size: '${{ consts.worker_settings.extras.maxGapsPerRun }}',
      });
    });

    it('forwards the saved lookback and max gaps per run to the sweep', () => {
      const saved = { lookbackDays: 30, maxGapsPerRun: 20 };
      const rendered = parse(renderRuleCoverageWorker(saved)) as WorkflowYaml;
      const [dispatch] = flattenSteps(rendered.steps as unknown as NestedStep[]);

      expect((rendered.consts as Record<string, Record<string, unknown>>).worker_settings).toEqual({
        settingsVersion: 1,
        autonomy: 'assisted',
        scheduleInterval: '6h',
        extras: saved,
      });

      const inputs = dispatch.with?.inputs as Record<string, unknown>;
      expect(resolveExpression(inputs.autonomy_level, { consts: rendered.consts })).toBe(
        'assisted'
      );
      expect(resolveExpression(inputs.lookback_days, { consts: rendered.consts })).toBe(30);
      expect(resolveExpression(inputs.batch_size, { consts: rendered.consts })).toBe(20);
      for (const key of ['lookback_days', 'batch_size']) {
        expect(inputs[key]).toMatch(/^\$\{\{/);
      }
    });

    it('echoes the sweep counts and failure flags as its own output', () => {
      const emit = flattenSteps(worker.steps as unknown as NestedStep[]).find(
        ({ name }) => name === 'emit_result'
      );
      const declared = (worker.outputs as Array<{ name: string }>).map(({ name }) => name);
      const sweepOutput = {
        pending: 3,
        started: 1,
        in_flight: 2,
        search_failed: true,
        lookup_failed: false,
      };
      const context = { steps: { run_rule_coverage: { output: sweepOutput } } };

      expect(declared).toEqual(Object.keys(sweepOutput));
      expect(Object.keys(emit?.with ?? {})).toEqual(Object.keys(sweepOutput));
      for (const [key, value] of Object.entries(sweepOutput)) {
        expect(resolveExpression(emit?.with?.[key], context)).toBe(value);
      }
    });

    // A failed sweep (a failed dependency check or gap search) must fail this run too.
    // The sweep runs synchronously and a failed child fails the step, so the step must
    // not continue on failure.
    it('fails the run when the sweep fails', () => {
      const run = flattenSteps(worker.steps as unknown as NestedStep[]).find(
        ({ name }) => name === 'run_rule_coverage'
      );

      expect(run?.type).toBe('workflow.execute');
      expect(run?.['on-failure']).toBeUndefined();
    });
  });

  describe('detection rule workflow definitions', () => {
    // `| default: []` silently resolves to undefined because Liquid has no array
    // literal, which breaks any foreach whose source step produced no rows.
    it('never falls back to a bare [] literal in the detection workflows', () => {
      for (const id of DETECTION_WORKFLOW_IDS) {
        const withoutComments = getManagedYaml(id)
          .split('\n')
          .filter((line) => !line.trimStart().startsWith('#'))
          .join('\n');

        expect(withoutComments).not.toMatch(/default:\s*\[\s*\]/);
      }
    });

    // Liquid cannot group a condition with parentheses; it raises a tokenization error
    // that fails the step at runtime, long after the definition installs cleanly.
    it('groups no step condition with parentheses', () => {
      const conditions = DETECTION_WORKFLOW_IDS.flatMap((id) => {
        const { steps } = parse(getManagedYaml(id)) as WorkflowYaml;
        return flattenSteps(steps as unknown as NestedStep[]).flatMap(
          ({ name, if: stepIf, condition }) =>
            [stepIf, condition].filter(Boolean).map((expr) => [name, expr] as const)
        );
      });

      expect(conditions.length).toBeGreaterThan(0);
      for (const [name, expr] of conditions) {
        expect({ name, expr }).toEqual({ name, expr: expect.not.stringContaining('(') });
      }
    });

    // A legacy `type: array` output is compiled to an array of scalars, so emitting
    // objects through one fails output validation at runtime.
    it('declares no array outputs in the detection workflows', () => {
      for (const id of DETECTION_WORKFLOW_IDS) {
        const { outputs } = parse(getManagedYaml(id)) as WorkflowYaml;
        const declared = Array.isArray(outputs) ? (outputs as Array<{ type?: string }>) : [];

        expect(declared.map(({ type }) => type)).not.toContain('array');
      }
    });

    // The preview API validates timeframeEnd with zod's `.datetime()`, which rejects a
    // UTC offset and only accepts a `Z` suffix.
    it('sends every preview timeframeEnd as UTC', () => {
      for (const id of [
        ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
        ALERTZERO_RULE_CREATION_WORKFLOW_ID,
      ]) {
        const lines = getManagedYaml(id)
          .split('\n')
          .filter((line) => line.includes('timeframeEnd'));

        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line).not.toContain('%:z');
        }
      }
    });

    // The decision lives on the investigation as a proposal, and the gate workflow
    // creates the rule as the approver. The worker itself must neither gate nor create.
    it('gates the creation worker through the investigation proposal', () => {
      const { steps } = parse(getManagedYaml(ALERTZERO_RULE_CREATION_WORKFLOW_ID)) as WorkflowYaml;
      const all = flattenSteps(steps as unknown as NestedStep[]);
      const types = all.map(({ type }) => type);

      expect(types).not.toContain('waitForApproval');
      expect(types).not.toContain('waitForInput');
      expect(types).not.toContain('security.createRule');

      const gates = all.filter(
        ({ type, with: input }) =>
          type === 'workflow.execute' &&
          input?.['workflow-id'] === ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID
      );
      expect(gates).toHaveLength(1);
      const inputs = gates[0].with?.inputs as Record<string, unknown>;
      expect(inputs.actionWorkflowId).toBe('system-alertzero-action-create-rule');
      expect(inputs.actionInput).toBe('${{ steps.draft_creation.output.structured_output.rule }}');
    });

    // A failed diagnosis must reach the analyst and still fail the review: the fallback
    // posts the error to the investigation, and without `continue` the engine re-throws.
    it('tells the investigation when the diagnosis fails, and still fails the review', () => {
      const { steps } = parse(
        getManagedYaml(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID)
      ) as WorkflowYaml;
      const diagnose = flattenSteps(steps as unknown as NestedStep[]).find(
        ({ name }) => name === 'diagnose_rule'
      );
      const { continue: shouldContinue, fallback } = (diagnose?.['on-failure'] ?? {}) as {
        continue?: boolean;
        fallback?: NestedStep[];
      };
      const [post] = fallback ?? [];

      expect(shouldContinue).toBeUndefined();
      expect(post?.type).toBe('ai.conversation.add_user_message');
      expect(post?.with?.conversation_id).toBe(
        '{{ steps.find_or_create_investigation.output.investigationConversationId }}'
      );
      expect(String(post?.with?.message)).toContain('{{ steps.diagnose_rule.error.message }}');
    });

    // Every change type decides at the proposal gate, which runs the action as
    // the approver.
    it('gates the review through the investigation proposal workflow', () => {
      const { steps } = parse(
        getManagedYaml(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID)
      ) as WorkflowYaml;
      const all = flattenSteps(steps as unknown as NestedStep[]);

      expect(all.map(({ type }) => type)).not.toContain('waitForApproval');
      expect(all.map(({ type }) => type)).not.toContain('waitForInput');

      const proposals = all.filter(
        ({ type, with: input }) =>
          type === 'workflow.execute' &&
          input?.['workflow-id'] === ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID
      );
      expect(proposals.map(({ name }) => name)).toEqual([
        'propose_entry',
        'propose_query',
        'propose_risk_score',
        'propose_exception',
        'propose_threshold',
        'propose_schedule',
        'propose_manual',
      ]);

      const [entry, action, settings, exception, threshold, schedule, manual] = proposals;
      const entryInputs = entry.with?.inputs as Record<string, unknown>;
      const actionInputs = action.with?.inputs as Record<string, unknown>;
      const settingsInputs = settings.with?.inputs as Record<string, unknown>;
      const exceptionInputs = exception.with?.inputs as Record<string, unknown>;
      const manualInputs = manual.with?.inputs as Record<string, unknown>;

      // Manual autonomy stops once for permission to do the work; the entry gate
      // carries no action and a dismissal terminates the run before diagnosis.
      const gate = all.find(({ name }) => name === 'entry_gate')!;
      expect(gate.type).toBe('if');
      expect(gate.condition).toContain("inputs.autonomy_level == 'manual'");
      expect(gate.condition).toContain(
        'steps.find_or_create_investigation.output.investigationConversationId != null'
      );
      expect((gate.steps ?? []).map(({ name }) => name)).toEqual([
        'propose_entry',
        'entry_decision',
      ]);
      expect(gate).not.toHaveProperty('else');
      expect(entryInputs).not.toHaveProperty('actionWorkflowId');
      expect(entryInputs).not.toHaveProperty('actionInput');
      // No action, so no inherited category; the queue drops an uncategorised proposal.
      expect(entryInputs.category).toBe('configure');
      // Only an approval continues: it matches no case and falls through to diagnosis.
      // A gate nobody answered reports an empty decision and must stop, not pass as an
      // approval.
      const entryDecision = all.find(({ name }) => name === 'entry_decision')!;
      expect(entryDecision.type).toBe('switch');
      expect(
        (entryDecision.cases ?? []).map(({ match, steps: caseSteps }) => [
          match,
          caseSteps.map(({ name }) => name),
        ])
      ).toEqual([
        [
          'dismissed',
          [
            'mark_alerts_declined',
            'close_investigation_declined',
            'report_investigation_closed_declined',
            'report_review_completed_declined',
            'stop_declined',
          ],
        ],
        ['expired', ['report_review_completed_undecided', 'stop_expired']],
      ]);
      expect(entryDecision.default).toBeUndefined();
      for (const [decision, routed] of [
        ['approved', ''],
        ['dismissed', 'dismissed'],
        ['', 'expired'],
      ]) {
        expect(
          createWorkflowLiquidEngine().parseAndRenderSync(String(entryDecision.expression), {
            steps: { propose_entry: { output: { decision } } },
          })
        ).toBe(routed);
      }
      const stopExpired = all.find(({ name }) => name === 'stop_expired')!;
      expect(stopExpired.type).toBe('workflow.output');
      expect(stopExpired.with).toEqual({
        rule_uuid: '{{ inputs.rule_uuid }}',
        approved: false,
        applied: false,
      });
      const diagnoseIndex = all.findIndex(({ name }) => name === 'diagnose_rule');
      const stopIndex = all.findIndex(({ name }) => name === 'stop_declined');
      expect(all.findIndex(({ name }) => name === 'propose_entry')).toBeLessThan(stopIndex);
      expect(stopIndex).toBeLessThan(diagnoseIndex);
      expect(all[stopIndex].type).toBe('workflow.output');

      expect(actionInputs.actionWorkflowId).toBe(ALERTZERO_ACTION_EDIT_RULE_WORKFLOW_ID);
      expect(actionInputs.actionInput).toEqual({
        id: '{{ inputs.rule_uuid }}',
        expected_revision: '${{ steps.fetch_rule.output.revision }}',
        query: '{{ steps.diagnose_rule.output.structured_output.proposed_query }}',
      });
      // Same edit-rule action as the query path; it patches only the fields it is given.
      expect(settingsInputs.actionWorkflowId).toBe(ALERTZERO_ACTION_EDIT_RULE_WORKFLOW_ID);
      expect(settingsInputs.actionWorkflowId).toBe(actionInputs.actionWorkflowId);
      expect(settingsInputs.actionInput).toEqual({
        id: '{{ inputs.rule_uuid }}',
        expected_revision: '${{ steps.fetch_rule.output.revision }}',
        // `${{ }}` keeps the score a number.
        risk_score: '${{ steps.diagnose_rule.output.structured_output.proposed_risk_score }}',
        severity: '{{ steps.diagnose_rule.output.structured_output.proposed_severity }}',
      });
      // An exception is not a rule patch, so it has its own action.
      expect(exceptionInputs.actionWorkflowId).toBe(
        ALERTZERO_ACTION_ADD_RULE_EXCEPTION_WORKFLOW_ID
      );
      const exceptionActionInput = exceptionInputs.actionInput as Record<string, string>;
      expect(exceptionActionInput.rule_id).toBe('{{ inputs.rule_uuid }}');
      // `${{ }}` keeps the entries as objects.
      // The bounded copy, never the raw agent output.
      expect(exceptionActionInput.entries).toBe(
        '${{ steps.bound_exception_entries.output.entries_json | json_parse }}'
      );
      expect(manualInputs).not.toHaveProperty('actionWorkflowId');
      expect(manualInputs).not.toHaveProperty('actionInput');
      // Same reason as the entry gate.
      expect(manualInputs.category).toBe('configure');

      // One switch on the change type: the engine runs the first matching arm only.
      const fork = all.find(({ name }) => name === 'propose_tuning')!;
      expect(fork.type).toBe('switch');
      expect(fork.if).toContain(
        'steps.find_or_create_investigation.output.investigationConversationId != null'
      );
      expect(fork.expression).toContain('steps.diagnose_rule.output.structured_output.change_type');
      expect((fork.cases ?? []).map(({ match }) => match)).toEqual([
        'query',
        'risk_score',
        'exception',
        'threshold',
        'schedule',
      ]);
      expect(
        (fork.cases ?? []).map(({ steps: armSteps }) => armSteps.map(({ name }) => name))
      ).toEqual([
        ['propose_query'],
        ['propose_risk_score'],
        ['attach_exception', 'propose_exception'],
        ['incomplete_threshold_output', 'propose_threshold'],
        ['propose_schedule'],
      ]);
      // The manual proposal is the default arm, so an unrecognised change type
      // still reaches the analyst.
      expect((fork.default ?? []).map(({ name }) => name)).toEqual(['propose_manual']);

      // The `entry_gate` if-step guards the entry proposal and the switch guards the
      // arms; propose_threshold also has a step-level guard (incomplete_threshold_output)
      // verified by the case-arm assertion above.
      for (const proposal of [entry, action, settings, exception, threshold, schedule, manual]) {
        expect(proposal).not.toHaveProperty('if');
      }
      for (const proposal of proposals) {
        expect(proposal).not.toHaveProperty('on-failure');
      }
      for (const proposal of [action, settings, exception, manual]) {
        expect((proposal.with?.inputs as Record<string, unknown>).comment).toBe(
          '{{ steps.compose_proposal.output.comment }}'
        );
      }
      // The actions declare always-gate, so no caller-side auto-approve.
      for (const proposal of [action, settings, exception]) {
        expect((proposal.with?.inputs as Record<string, unknown>).autoApprove).toBe(false);
      }
      // The edit-rule action declares no impact, so the caller's value is shown.
      expect(actionInputs.impact).toBe('medium');
      expect(settingsInputs.impact).toBe('low');
    });

    // The review parks in WAITING_FOR_CHILD while the gate holds the decision,
    // and the engine's default 6h workflow timeout would cancel it under the
    // analyst. What it has to outlive is the *deadline* its own proposals get,
    // not the gate workflow's `settings.timeout` — that is a sentinel meaning
    // "never", so comparing against it would only ever assert that this
    // workflow's timeout is longer than a year.
    it('outlives the decision deadline its own proposals get', () => {
      const review = parse(
        getManagedYaml(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID)
      ) as WorkflowYaml;
      const hours = (timeout: unknown) => Number(String(timeout).replace(/h$/, ''));

      // None of this workflow's gates passes `expiresIn`, so each takes the
      // gate's 72h default — the bridge forwards the field unset. A gate that
      // starts asking for its own deadline has to be checked against the
      // ceiling here.
      //
      // Flattened, not top-level: `propose_entry` sits inside `entry_gate`, and
      // the other six hang off `propose_tuning`'s switch cases and default.
      const proposals = flattenSteps(review.steps as NestedStep[]).filter(
        (step) => step.with?.['workflow-id'] === ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID
      );
      expect(proposals.length).toBe(7);
      for (const proposal of proposals) {
        expect((proposal.with?.inputs as Record<string, unknown>)?.expiresIn).toBeUndefined();
      }

      expect(String(review.settings?.timeout)).toMatch(/^\d+h$/);
      expect(hours(review.settings?.timeout)).toBeGreaterThan(72);
    });

    // The sweep has no ai.agent step; the diagnosing skill lives in the review child.
    it('keeps the skills inside the workers themselves', () => {
      const workerSkills = (id: string) =>
        projectSkillsFromDefinition(parse(getManagedYaml(id)) as WorkflowYaml, undefined);

      expect(workerSkills(ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID)).toEqual([]);
      expect(workerSkills(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'investigate-rule', kind: 'skill' })])
      );
      expect(workerSkills(ALERTZERO_RULE_CREATION_WORKFLOW_ID)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'detection-rule-edit', kind: 'skill' }),
        ])
      );
    });

    describe('rule tuning alert marking', () => {
      const tuning = parse(
        getManagedWorkflowDefinition(ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID)!.yaml!
      ) as WorkflowYaml;
      const review = parse(
        getManagedWorkflowDefinition(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID)!.yaml!
      ) as WorkflowYaml;
      const tuningSteps = flattenSteps(tuning.steps as unknown as NestedStep[]);
      const reviewSteps = flattenSteps(review.steps as unknown as NestedStep[]);
      const screen = tuningSteps.find(({ name }) => name === 'screen_rule_fp_rates')!;
      const screenQuery = String(screen.with?.query);
      const harvest = tuningSteps.find(({ name }) => name === 'harvest_fp_alerts_by_rule')!;
      const harvestQuery = String(harvest.with?.query);
      const reviewedTag = (tuning.consts as Record<string, string>).reviewed_tag;
      const tagSteps = reviewSteps.filter(({ type }) => type === 'security.setAlertTags');

      // The newest reviewed alert is a per-rule watermark: every FP at or before it
      // counts as addressed, tagged or not, so FPs beyond the tagged newest-100 batch
      // cannot be rediagnosed on the next sweep.
      it('retires everything at or before the newest reviewed alert', () => {
        expect(reviewedTag).toEqual(expect.any(String));
        expect(harvestQuery).toContain('MV_CONTAINS(`kibana.alert.workflow_tags`');
        expect(harvestQuery).toContain('{{ consts.reviewed_tag }}');
        expect(harvestQuery).toContain('INLINE STATS reviewed_watermark = MAX(@timestamp)');
        expect(harvestQuery).toContain('BY `kibana.alert.rule.uuid`');
        expect(harvestQuery).toContain(
          '(reviewed_watermark IS NULL OR @timestamp > reviewed_watermark)'
        );
      });

      // Security alerts are indexed with `_id = kibana.alert.uuid`; reading the uuid
      // from doc values avoids the stored-fields loader `METADATA _id` needs, which
      // dominated the harvest's run time.
      it('keys the recency sort on the alert uuid instead of _id', () => {
        expect(harvestQuery).not.toContain('METADATA _id');
        expect(harvestQuery).toContain(
          'fp_recency_key = CONCAT(DATE_FORMAT("yyyyMMddHHmmssSSS", @timestamp), "|", `kibana.alert.uuid`)'
        );
      });

      // The rate is measured over every alert of the rule in the window, in a plain
      // STATS over doc values; the harvest then reads only the FPs of the rules that
      // passed, so the unreviewed queue never dilutes or inflates the rate.
      it('measures FP rate independently from the unreviewed work queue', () => {
        expect(screenQuery).toContain('fp_count = COUNT(*) WHERE is_fp');
        expect(screenQuery).toContain('fp_count * 100 >= total_count');
        expect(screenQuery).not.toContain('INLINE STATS');
        expect(harvestQuery).not.toContain('total_count');

        const filter = JSON.stringify(harvest.with?.filter);
        expect(filter).toContain('"term":{"kibana.alert.workflow_status":"closed"}');
        expect(filter).toContain('"term":{"kibana.alert.workflow_reason":"false_positive"}');
        expect(filter).toContain(
          '"terms":{"kibana.alert.rule.uuid":"${{ steps.resolve_screened_rules.output.rows | map: \'0\' }}"'
        );
      });

      // untagged_fp_count counts every FP without the reviewed tag, and every unreviewed
      // FP is untagged, so it bounds the unreviewed count from above: the screen's
      // min_fp_count check can only let through rules the harvest then rejects, never
      // drop a real candidate.
      it('pre-filters on the FP count without replacing the harvest gate', () => {
        expect(screenQuery).toContain(
          'AND untagged_fp_count >= {{ inputs.min_fp_count | default: consts.min_fp_count }}'
        );
        expect(screenQuery).toContain(
          'untagged_fp_count = COUNT(*) WHERE is_fp AND NOT MV_CONTAINS(`kibana.alert.workflow_tags`, "{{ consts.reviewed_tag }}")'
        );
        expect(harvestQuery).toContain(
          'WHERE fp_count >= {{ inputs.min_fp_count | default: consts.min_fp_count }}'
        );
      });

      // A reviewed rule keeps its tagged FPs in the window and would outrank
      // unreviewed rules for the screen's slots on fp_count alone; ranking on
      // untagged FPs lets it fall out while the rate gate still counts every FP.
      it('ranks the screen on untagged false positives', () => {
        expect(screenQuery).toContain('| SORT untagged_fp_count DESC');
        expect(screenQuery).not.toContain('SORT fp_count');
        expect(screenQuery).toContain('fp_count * 100 >= total_count');
      });

      // The review tags only the newest 100 ids; the watermark retires the older
      // untagged FPs with them. A rule with hundreds of FPs would keep a positive
      // untagged count after its review, so the screen compares the newest FP with
      // the newest reviewed alert, in the same pass, exactly as the harvest does.
      // The watermark is taken over FP alerts only, as the harvest's is (its DSL filter
      // keeps FPs only), so a reopened tagged alert moves both the same way.
      it('drops fully reviewed rules in the screen, whatever their size', () => {
        expect(screenQuery).toContain('last_fp_at = MAX(@timestamp) WHERE is_fp');
        expect(screenQuery).toContain(
          'reviewed_watermark = MAX(@timestamp) WHERE is_fp AND MV_CONTAINS(`kibana.alert.workflow_tags`, "{{ consts.reviewed_tag }}")'
        );
        expect(screenQuery).toContain(
          '| WHERE (reviewed_watermark IS NULL OR last_fp_at > reviewed_watermark)'
        );
        expect(screenQuery).not.toContain('INLINE STATS');
      });

      it('screens only when there are enabled rules and harvests only screened rules', () => {
        const resolveEnabled = tuningSteps.find(({ name }) => name === 'resolve_enabled_rules')!;
        const resolveScreened = tuningSteps.find(({ name }) => name === 'resolve_screened_rules')!;

        expect(String(resolveEnabled.if)).toContain('steps.list_enabled_rules.error == null');
        expect(String(screen.if)).toContain('steps.resolve_enabled_rules.output.count > 0');
        expect(String(harvest.if)).toContain('steps.resolve_screened_rules.output.count > 0');
        expect(screen['on-failure']).toEqual({ continue: true });

        const filter = JSON.stringify(screen.with?.filter);
        expect(filter).toContain(
          '"terms":{"kibana.alert.rule.uuid":"${{ steps.resolve_enabled_rules.output.rule_uuids }}"'
        );
        expect(String(resolveScreened.with?.count)).toContain(
          "where_exp: 'row', 'steps.resolve_enabled_rules.output.rule_revision_keys contains row[3]' | size"
        );
      });

      // A review can outlive its sweep (cancelled sweep, manual run). Its rule must
      // not consume a sweep slot again while the gate is pending, so the harvest
      // excludes rules with an in-flight review, and fails open when the lookup or
      // the group-key parse cannot be trusted.
      it('skips rules whose review is still in flight', () => {
        const lookup = tuningSteps.find(({ name }) => name === 'list_active_reviews')!;
        const path = String(lookup.with?.path);
        const nonTerminal = [
          'pending',
          'waiting',
          'waiting_for_input',
          'waiting_for_child',
          'running',
          'queued',
        ];

        expect(path).toContain(
          `/api/workflows/workflow/${ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID}/executions?`
        );
        for (const status of nonTerminal) {
          expect(path).toContain(`statuses=${status}`);
        }
        expect(lookup['on-failure']).toEqual({ continue: true });

        const resolve = tuningSteps.find(({ name }) => name === 'resolve_active_rules')!;
        expect(String(resolve.if)).toContain(
          'parsed_count == steps.collect_active_rules.output.expected'
        );

        const filter = JSON.stringify(screen.with?.filter);
        expect(filter).toContain('must_not');
        expect(filter).toContain(
          '"kibana.alert.rule.uuid":"${{ steps.resolve_active_rules.output.rule_uuids | default: consts.no_rows }}"'
        );
      });

      // `kibana.alert.rule.enabled` on an alert is a creation-time snapshot, and a
      // deleted rule's alerts outlive it, so both kinds would keep taking harvest
      // slots until their FPs age out of the window. The sweep lists the space's
      // enabled rules first and scopes the screen to them, so only live rules compete.
      it('screens only rules that are enabled right now', () => {
        const lookup = tuningSteps.find(({ name }) => name === 'list_enabled_rules')!;
        const resolveEnabled = tuningSteps.find(({ name }) => name === 'resolve_enabled_rules')!;
        const rows = tuningSteps.find(({ name }) => name === 'resolve_fanout_rows')!;
        const resolveScreened = tuningSteps.find(({ name }) => name === 'resolve_screened_rules')!;
        const fanOut = tuningSteps.find(({ name }) => name === 'run_reviews')!;

        const path = String(lookup.with?.path);
        // The alerting _find honours `fields`; the detection engine one returns 500.
        expect(path).toContain('/api/alerting/rules/_find?');
        expect(path).toContain(
          "{{ 'alert.attributes.enabled: true and alert.attributes.consumer: siem' | url_encode }}"
        );
        expect(path).toContain('per_page={{ consts.enabled_rules_page_size }}');
        expect(path).toContain('fields=revision');
        expect(lookup['on-failure']).toEqual({ continue: true });
        expect(String(resolveEnabled.with?.rule_uuids)).toContain(
          "steps.list_enabled_rules.output.data | default: consts.no_rows | map: 'id'"
        );
        // The result window is the saved-objects page cap; a fuller space is reported.
        const consts = (tuning as unknown as { consts: Record<string, number> }).consts;
        expect(consts.enabled_rules_page_size).toBe(10000);
        expect(String(resolveEnabled.with?.truncated)).toBe(
          '${{ steps.list_enabled_rules.output.total > consts.enabled_rules_page_size }}'
        );
        const report = tuningSteps.find(({ name }) => name === 'report_worker_run_completed')!;
        expect(String(report.with?.degraded_reason)).toContain(
          '{% elsif steps.resolve_enabled_rules.output.truncated %}capacity'
        );
        expect(String(report.with?.run_outcome)).toContain(
          '{%- elsif steps.resolve_enabled_rules.output.truncated -%}\ndegraded_partial'
        );

        const rowsExpr = String(rows.with?.rows);
        expect(rowsExpr).toContain(
          "where_exp: 'row', 'steps.resolve_enabled_rules.output.rule_revision_keys contains row[4]'"
        );
        // No `default` after where_exp: an empty filtered array is legitimate and a
        // default would resurrect every disabled candidate.
        expect(rowsExpr).not.toMatch(/where_exp:.*\| default:/);
        expect(String(resolveScreened.with?.rows)).not.toMatch(/where_exp:.*\| default:/);
        // The engine's rehydration planner cannot see step paths inside the quoted
        // where_exp argument. This direct reference keeps the keys resident.
        expect(String(rows.with?.rule_revision_keys)).toContain(
          '${{ steps.resolve_enabled_rules.output.rule_revision_keys }}'
        );
        // Slice after the enabled filter: the pool overscans the launch cap so
        // disabled candidates cannot starve enabled rules ranked below them.
        expect(rowsExpr).toContain('| slice: 0, steps.resolve_screened_rules.output.fanout_limit');
        expect(String(resolveScreened.with?.fanout_limit)).toContain(
          'inputs.max_rules_per_sweep | default: consts.max_rules_per_sweep'
        );

        expect(String((fanOut as NestedStep & { foreach?: string }).foreach)).toContain(
          'steps.resolve_fanout_rows.output.rows'
        );
      });

      // Rule A was edited after its false positives, so they came from an older
      // version. Rule B was not edited. Only rule B should be reviewed.
      it('reviews a rule only on false positives from its current version', () => {
        const resolveEnabled = tuningSteps.find(({ name }) => name === 'resolve_enabled_rules')!;
        const resolveScreened = tuningSteps.find(({ name }) => name === 'resolve_screened_rules')!;
        const rows = tuningSteps.find(({ name }) => name === 'resolve_fanout_rows')!;

        expect(screenQuery).toContain('BY `kibana.alert.rule.uuid`, `kibana.alert.rule.revision`');
        expect(harvestQuery).toContain('BY `kibana.alert.rule.uuid`, `kibana.alert.rule.revision`');

        const currentVersions = createWorkflowLiquidEngine().parseAndRenderSync(
          String(resolveEnabled.with?.rule_revision_keys),
          {
            steps: {
              list_enabled_rules: {
                output: {
                  data: [
                    { id: 'rule-a', revision: 2 },
                    { id: 'rule-b', revision: 5 },
                  ],
                },
              },
            },
          }
        );
        const steps = {
          resolve_enabled_rules: { output: { rule_revision_keys: currentVersions } },
          resolve_screened_rules: { output: { fanout_limit: 10 } },
        };

        // The last column is the "rule@version" key both queries add to each row.
        const screenedRows = resolveExpression(resolveScreened.with?.rows, {
          consts: tuning.consts,
          steps: {
            ...steps,
            screen_rule_fp_rates: {
              output: {
                values: [
                  ['rule-a', 20, 12, ',rule-a@1,'],
                  ['rule-b', 20, 15, ',rule-b@5,'],
                ],
              },
            },
          },
        });
        expect(screenedRows).toEqual([['rule-b', 20, 15, ',rule-b@5,']]);

        const ruleAOldVersion = ['rule-a', 12, '2026-10-01T00:00:00.000Z', ['a1'], ',rule-a@1,'];
        const ruleBCurrentVersion = [
          'rule-b',
          15,
          '2026-10-01T00:00:00.000Z',
          ['b1'],
          ',rule-b@5,',
        ];
        const reviewedRows = resolveExpression(rows.with?.rows, {
          consts: tuning.consts,
          steps: {
            ...steps,
            harvest_fp_alerts_by_rule: {
              output: { values: [ruleAOldVersion, ruleBCurrentVersion] },
            },
          },
        });
        expect(reviewedRows).toEqual([ruleBCurrentVersion]);
      });

      // The harvest no longer carries the rule's totals; the review gets them from
      // the screen row with the same rule@revision key.
      it('hands each review the totals of its own screen row', () => {
        const resolveTotals = tuningSteps.find(({ name }) => name === 'resolve_totals')!;
        const launch = tuningSteps.find(({ name }) => name === 'run_review')!;
        const launchInputs = launch.with?.inputs as Record<string, string>;

        const row = resolveExpression(resolveTotals.with?.row, {
          foreach: { item: ['rule-b', 15, '2026-10-01T00:00:00.000Z', ['b1'], ',rule-b@5,'] },
          steps: {
            resolve_screened_rules: {
              output: {
                rows: [
                  ['rule-a', 20, 12, ',rule-a@1,'],
                  ['rule-b', 20, 15, ',rule-b@5,'],
                ],
              },
            },
          },
        });

        expect(row).toEqual(['rule-b', 20, 15, ',rule-b@5,']);
        expect(launchInputs.total_alert_count).toBe(
          '${{ steps.resolve_totals.output.row.1 | default: 0 }}'
        );
        expect(launchInputs.total_fp_count).toBe(
          '${{ steps.resolve_totals.output.row.2 | default: 0 }}'
        );
      });

      describe('expiring stale tuning proposals', () => {
        const expireStaleProposalsStep = tuningSteps.find(
          ({ name }) => name === 'expire_stale_tuning_proposals'
        ) as NestedStep & {
          foreach?: string;
        };
        const fetchProposalRuleStep = tuningSteps.find(
          ({ name }) => name === 'fetch_proposal_rule'
        )!;
        const expireSteps = ['expire_deleted_rule_proposal', 'expire_changed_rule_proposal'].map(
          (stepName) => tuningSteps.find(({ name }) => name === stepName)!
        );

        const stepWith = (stepName: string) =>
          tuningSteps.find(({ name }) => name === stepName)!.with as Record<string, unknown>;

        it.each(['count_pending_tuning_proposals', 'list_pending_tuning_proposals'])(
          '%s asks only for tuning proposals, not Rule Coverage ones',
          async (stepName) => {
            const query = stepWith(stepName).query as Record<string, unknown>;
            const actions = await createWorkflowLiquidEngine().parseAndRender(
              String(query.actionWorkflowIds),
              { consts: tuning.consts }
            );

            expect(actions).toBe(
              'system-alertzero-action-edit-rule,system-alertzero-action-add-rule-exception'
            );
            expect(query).toEqual(
              expect.objectContaining({ status: 'pending', origin: 'alertzero' })
            );
          }
        );

        // Last page first, so expiring a proposal never shifts one the sweep has yet to read.
        it.each([
          ['no pending proposals', { output: { total: 0 } }, []],
          ['a failed count', { error: { message: 'HTTP 500' } }, []],
          ['one page', { output: { total: 100 } }, ['0']],
          ['three pages', { output: { total: 250 } }, ['200', '100', '0']],
          ['more pages than the cap', { output: { total: 900 } }, ['400', '300', '200', '100', '0']],
        ])('reads every page, last first, for %s', async (_, count, expected) => {
          const offsets = await createWorkflowLiquidEngine().parseAndRender(
            String(stepWith('resolve_tuning_proposal_pages').offsets),
            { consts: tuning.consts, steps: { count_pending_tuning_proposals: count } }
          );
          const walk = tuningSteps.find(({ name }) => name === 'walk_tuning_proposal_pages') as
            | (NestedStep & { foreach?: string })
            | undefined;

          expect(
            resolveExpression(walk!.foreach, {
              steps: { resolve_tuning_proposal_pages: { output: { offsets: offsets.trim() } } },
            })
          ).toEqual(expected);
        });

        it('lists each page at its own offset', () => {
          const query = stepWith('list_pending_tuning_proposals').query as Record<string, unknown>;

          expect(query.from).toBe('{{ foreach.item }}');
          expect(query.size).toBe(100);
        });

        // A Kibana without the list's action filter returns every proposal.
        it('checks only tuning proposals, even when the page holds others', () => {
          const edit = { actionWorkflowId: 'system-alertzero-action-edit-rule' };
          const exception = { actionWorkflowId: 'system-alertzero-action-add-rule-exception' };
          const install = { actionWorkflowId: 'system-alertzero-action-install-prebuilt-rule' };
          const listed = (list: unknown) => ({
            consts: tuning.consts,
            steps: { list_pending_tuning_proposals: list },
          });

          expect(
            resolveExpression(
              expireStaleProposalsStep.foreach,
              listed({ output: { proposals: [edit, install, exception] } })
            )
          ).toEqual([edit, exception]);
          expect(
            resolveExpression(expireStaleProposalsStep.foreach, listed({ error: { message: 'x' } }))
          ).toEqual([]);
        });

        it("looks up an exception proposal's rule by rule_id, not id", async () => {
          const path = await createWorkflowLiquidEngine().parseAndRender(
            String(fetchProposalRuleStep.with?.path),
            {
              workflow: { spaceId: 'default' },
              foreach: { item: { actionInput: { rule_id: 'rule-1' } } },
            }
          );

          expect(path).toBe('/s/default/api/detection_engine/rules?id=rule-1');
        });

        const proposal = (expectedRevision?: number) => ({
          id: 'proposal-1',
          actionInput: { id: 'rule-1', expected_revision: expectedRevision },
        });

        it.each([
          [
            'a deleted rule',
            { error: { message: 'HTTP 404: Not Found' } },
            0,
            ['expire_deleted_rule_proposal'],
          ],
          ['a failed rule read', { error: { message: 'HTTP 500: Internal Server Error' } }, 0, []],
          ['an edited rule', { output: { revision: 1 } }, 0, ['expire_changed_rule_proposal']],
          ['an unchanged rule', { output: { revision: 0 } }, 0, []],
          ['a proposal without a revision', { output: { revision: 3 } }, undefined, []],
        ])('handles %s', (_, fetchRule, expectedRevision, expected) => {
          const context = {
            foreach: { item: proposal(expectedRevision) },
            steps: { fetch_proposal_rule: fetchRule },
          };
          const fired = expireSteps.filter((step) => resolveExpression(step.if, context) === true);

          expect(fired.map(({ name }) => name)).toEqual(expected);
        });

        it('explains why in plain text', async () => {
          const context = {
            foreach: { item: proposal(0) },
            steps: { fetch_proposal_rule: { output: { revision: 1, updated_by: 'jane' } } },
          };
          const engine = createWorkflowLiquidEngine();
          const [deleted, changed] = await Promise.all(
            expireSteps.map((step) => engine.parseAndRender(String(step.with?.rationale), context))
          );

          expect(deleted).toBe(
            "The rule was deleted after this proposal was created, so this tuning can't be applied."
          );
          expect(changed).toBe(
            'The rule was changed by "jane" after this proposal was created, so this tuning can\'t be applied.'
          );
        });
      });

      // The pool is cut in ES|QL before the enabled check runs, so it must exceed
      // the launch cap for the enabled filter to have anything to backfill from.
      it('overscans the harvest pool beyond the launch cap', () => {
        const consts = (tuning as unknown as { consts: Record<string, number> }).consts;
        expect(consts.max_candidate_rules).toBe(20);
        expect(consts.max_rules_per_sweep).toBe(10);
        expect(consts.max_candidate_rules).toBeGreaterThan(consts.max_rules_per_sweep);
        expect(consts.max_screened_rules).toBeGreaterThanOrEqual(consts.max_candidate_rules);
        expect(screenQuery).toContain('LIMIT {{ consts.max_screened_rules }}');
        expect(harvestQuery).toContain('LIMIT {{ consts.max_candidate_rules }}');

        const trigger = (
          tuning.triggers as unknown as Array<{
            type: string;
            inputs: { properties: Record<string, Record<string, unknown>> };
          }>
        ).find(({ type }) => type === 'manual')!;
        // The input can only lower the launch cap; the fan-out's parallel slots
        // are sized for the default.
        expect(trigger.inputs.properties.max_rules_per_sweep).toEqual(
          expect.objectContaining({ minimum: 1, maximum: consts.max_rules_per_sweep })
        );
      });

      it('does not split one rule history when its name changes', () => {
        for (const query of [screenQuery, harvestQuery]) {
          const groupClause = query.split('\n').find((line) => line.trimStart().startsWith('BY '));

          expect(groupClause).not.toContain('kibana.alert.rule.name');
        }
      });

      // The per-document exclusions live in the DSL filter so Lucene drops the rows
      // before ES|QL sees them.
      it('excludes EQL sequence members and bounds the window in the filter', () => {
        for (const step of [screen, harvest]) {
          const filter = JSON.stringify(step.with?.filter);

          expect(filter).toContain('"exists":{"field":"kibana.alert.group.index"}');
          expect(filter).toContain(
            '"range":{"@timestamp":{"gte":"now-{{ inputs.analysis_window_days | default: consts.analysis_window_days }}d"}}'
          );
        }
      });

      // The tag API writes to the alerts index of the space it runs in, so anything the
      // harvest reads outside that space could never be marked.
      it('harvests only the space it can tag in', () => {
        expect(screenQuery).toContain('FROM .alerts-security.alerts-{{ workflow.spaceId }}');
        expect(harvestQuery).toContain('FROM .alerts-security.alerts-{{ workflow.spaceId }}');
      });

      // A partial aggregation returns a short alert_ids list, so alerts that drove an
      // approved change would stay untagged and come back on the next sweep.
      it('refuses partial harvest results', () => {
        expect(screen.with?.allow_partial_results).toBe(false);
        expect(harvest.with?.allow_partial_results).toBe(false);
      });

      it('tags the harvested alerts once a decision is recorded', () => {
        expect(tagSteps.map(({ name }) => name)).toEqual([
          'mark_alerts_declined',
          'mark_alerts_dismissed',
          'mark_alerts_applied',
          'mark_alerts_acknowledged',
          'mark_alerts_stale',
        ]);

        const [declined, dismissed, applied, acknowledged, stale] = tagSteps;
        // A declined entry gate retires the alerts too, or the next sweep re-opens it.
        const entryDecision = reviewSteps.find(({ name }) => name === 'entry_decision')!;
        expect(
          entryDecision.cases
            ?.find(({ match }) => match === 'dismissed')
            ?.steps.map(({ name }) => name)
        ).toContain(declined.name);
        expect(declined.with?.tags_to_add).toEqual([
          '{{ consts.reviewed_tag }}',
          '{{ consts.dismissed_tag }}',
        ]);
        // One dismissal source: the gate.
        expect(dismissed.if).toContain(
          'steps.record_proposal_action_decision.output.dismissed == true'
        );
        expect(dismissed.if).not.toContain('review_tuning');
        const closeDismissed = reviewSteps.find(
          ({ name }) => name === 'close_investigation_dismissed'
        )!;
        expect(String(closeDismissed.if)).toContain(
          'steps.record_proposal_action_decision.output.dismissed == true'
        );
        expect(String(closeDismissed.if)).not.toContain('review_tuning');
        expect(dismissed.with?.tags_to_add).toEqual([
          '{{ consts.reviewed_tag }}',
          '{{ consts.dismissed_tag }}',
        ]);
        expect(applied.if).toContain(
          'steps.record_proposal_action_decision.output.applied == true'
        );
        expect(applied.with?.tags_to_add).toEqual([
          '{{ consts.reviewed_tag }}',
          '{{ consts.applied_tag }}',
        ]);
        // An approved action that failed on a stale target retires the alerts only when the
        // rule still exists, and marks them reviewed with no outcome tag.
        expect(stale.if).toBe('${{ steps.resolve_stale_action.output.processed == true }}');
        expect(stale.with?.tags_to_add).toEqual(['{{ consts.reviewed_tag }}']);
        // Approving a recommendation the pipeline cannot apply itself acknowledges
        // the manual follow-up and retires the alerts; the auto-apply path keeps
        // its alerts untagged on failure so a later sweep can retry.
        expect(acknowledged.if).toContain("steps.propose_manual.output.decision == 'approved'");
        // Keyed on the default arm's proposal, not on the change type. The arm also
        // runs for a value the three action arms do not match, and testing the type
        // would leave those alerts untagged after an approval.
        expect(acknowledged.if).not.toContain('change_type');
        expect(acknowledged.if).not.toContain('review_tuning');
        expect(acknowledged.with?.tags_to_add).toEqual([
          '{{ consts.reviewed_tag }}',
          '{{ consts.acknowledged_tag }}',
        ]);
        for (const step of tagSteps) {
          expect(step).not.toHaveProperty('on-failure');
        }
      });

      // One axis per question. What the analyst concluded is read off `decision`
      // on every arm; whether the change landed is read off `status`. A decision
      // cannot be read off `status`, because a dismissal and an approved
      // action-less proposal both report `no_action`.
      it('derives every decision flag from the right gate axis', () => {
        const decision = reviewSteps.find(
          ({ name }) => name === 'record_proposal_action_decision'
        )!;
        const flags = decision.with as Record<string, string>;

        for (const proposal of ['propose_query', 'propose_risk_score', 'propose_exception']) {
          expect(String(flags.applied)).toContain(`steps.${proposal}.output.status == 'succeeded'`);
          expect(String(flags.approved)).toContain(
            `steps.${proposal}.output.decision == 'approved'`
          );
          expect(String(flags.dismissed)).toContain(
            `steps.${proposal}.output.decision == 'dismissed'`
          );
        }
        // The manual proposal has no action, so only `decision` is meaningful.
        expect(String(flags.approved)).toContain(
          "steps.propose_manual.output.decision == 'approved'"
        );
        expect(String(flags.dismissed)).toContain(
          "steps.propose_manual.output.decision == 'dismissed'"
        );
        expect(String(flags.applied)).not.toContain('propose_manual');
        // Neither decision flag touches the status axis; only `applied` does.
        expect(String(flags.approved)).not.toContain('.output.status');
        expect(String(flags.dismissed)).not.toContain('.output.status');
        // Only one proposal step runs per review, so every flag is a plain or-chain.
        for (const flag of [flags.applied, flags.approved, flags.dismissed]) {
          expect(String(flag)).not.toContain(' and ');
        }

        // The per-change-type apply flags are gone.
        for (const name of ['record_apply_results', 'record_outcome']) {
          expect(reviewSteps.some((step) => step.name === name)).toBe(false);
        }

        const emit = reviewSteps.find(({ name }) => name === 'emit_result')!;
        const emitInputs = emit.with as Record<string, string>;
        expect(String(emitInputs.approved)).toContain(
          'steps.record_proposal_action_decision.output.approved == true'
        );
        expect(String(emitInputs.applied)).toContain(
          'steps.record_proposal_action_decision.output.applied == true'
        );
        for (const value of [emitInputs.approved, emitInputs.applied]) {
          expect(String(value)).not.toContain('review_tuning');
          expect(String(value)).not.toContain(' and ');
        }

        // The review changes no rule itself; the gate's action does, as the approver.
        for (const type of ['security.patchRule', 'security.createRuleException']) {
          expect(reviewSteps.filter((step) => step.type === type)).toEqual([]);
        }
        for (const name of [
          'apply_query_tuning',
          'apply_risk_score_tuning',
          'apply_exception_tuning',
        ]) {
          expect(reviewSteps.some((step) => step.name === name)).toBe(false);
        }
      });

      // Every editable field must be in the pick list, or edits to it would be dropped.
      it('patches every editable field it is given, and nothing else', () => {
        const yaml = parse(getManagedYaml(ALERTZERO_ACTION_EDIT_RULE_WORKFLOW_ID)) as WorkflowYaml;
        const actionSteps = flattenSteps(yaml.steps as unknown as NestedStep[]);
        const patchStep = actionSteps.find(({ type }) => type === 'security.patchRule')!;
        const [trigger] = yaml.triggers as unknown as Array<{
          inputs: { properties: { actionInput: { properties: Record<string, unknown> } } };
        }>;
        const editable = Object.keys(trigger.inputs.properties.actionInput.properties).filter(
          (key) => key !== 'expected_revision'
        );
        const patch = String(patchStep.with?.patch);

        expect(patch).toMatch(/^\$\{\{ inputs\.actionInput \| pick: /);
        expect(patch).not.toContain('expected_revision');
        for (const key of editable) {
          expect(patch).toContain(`'${key}'`);
        }

        // No impact on the action: the caller's value wins.
        const metadata = (yaml.consts as Record<string, Record<string, unknown>>).actionMetadata;
        expect(metadata).not.toHaveProperty('impact');
        expect(metadata.approvalPolicy).toBe('always-gate');
      });

      describe.each([
        ['edit', ALERTZERO_ACTION_EDIT_RULE_WORKFLOW_ID],
        ['exception', ALERTZERO_ACTION_ADD_RULE_EXCEPTION_WORKFLOW_ID],
      ])('refuses a stale %s proposal', (_kind, workflowId) => {
        it.each([
          ['a deleted rule', { error: { message: 'HTTP 404: Not Found' } }, 0, 'fail_rule_deleted'],
          [
            'any other read failure',
            { error: { message: 'HTTP 500: Internal Server Error' } },
            0,
            'fail_rule_read',
          ],
          ['a rule edited since', { output: { revision: 1 } }, 0, 'fail_rule_changed'],
          ['an unchanged rule', { output: { revision: 0 } }, 0, undefined],
          ['a proposal without a revision', { output: { revision: 3 } }, undefined, undefined],
        ])('for %s', (_, fetchRule, expectedRevision, expectedFailStep) => {
          const yaml = parse(getManagedYaml(workflowId)) as WorkflowYaml;
          const context = {
            inputs: { actionInput: { id: 'rule-1', expected_revision: expectedRevision } },
            steps: { fetch_rule: fetchRule },
          };
          const steps = flattenSteps(yaml.steps as unknown as NestedStep[]);
          const failStep = steps.find(
            ({ type, if: condition }) =>
              type === 'workflow.fail' && resolveExpression(condition, context) === true
          );

          expect(failStep?.name).toBe(expectedFailStep);
          // A deleted or edited rule never recovers, so the gate must not re-offer it. A failed
          // read can, so it stays retryable.
          if (
            expectedFailStep === 'fail_rule_deleted' ||
            expectedFailStep === 'fail_rule_changed'
          ) {
            expect(failStep?.with?.type).toBe('NonRetryableError');
          } else if (expectedFailStep === 'fail_rule_read') {
            expect(failStep?.with).not.toHaveProperty('type');
          }
          // The rule is only touched after every check has had its chance to stop the run.
          expect(steps.findIndex(({ type }) => type.startsWith('security.'))).toBeGreaterThan(
            steps.findIndex((step) => step === failStep)
          );
        });
      });

      // The gate validates actionInput against this schema at proposal creation.
      it('accepts any subset of editable fields but still checks their values', () => {
        const yaml = parse(getManagedYaml(ALERTZERO_ACTION_EDIT_RULE_WORKFLOW_ID)) as WorkflowYaml;
        const [trigger] = yaml.triggers as unknown as Array<{
          inputs: { properties: Record<string, unknown> };
        }>;
        const schema = convertJsonSchemaToZod(
          trigger.inputs.properties.actionInput as Parameters<typeof convertJsonSchemaToZod>[0]
        );
        const accepts = (actionInput: Record<string, unknown>) =>
          schema.safeParse(actionInput).success;

        expect(accepts({ id: 'r', query: 'a: b' })).toBe(true);
        expect(accepts({ id: 'r', risk_score: 21, severity: 'low' })).toBe(true);
        expect(accepts({ id: 'r', query: 'a: b', risk_score: 21 })).toBe(true);
        expect(accepts({ query: 'a: b' })).toBe(false);
        // Values are still checked.
        expect(accepts({ id: 'r', risk_score: '21' })).toBe(false);
        expect(accepts({ id: 'r', risk_score: 500 })).toBe(false);
        expect(accepts({ id: 'r', severity: 'informational' })).toBe(false);
        expect(accepts({ id: 'r', enabled: false })).toBe(false);
      });

      // An exception is not a rule patch, so it has its own action.
      it('creates the exception from entries the review passes as objects', () => {
        const yaml = parse(
          getManagedYaml(ALERTZERO_ACTION_ADD_RULE_EXCEPTION_WORKFLOW_ID)
        ) as WorkflowYaml;
        const actionSteps = flattenSteps(yaml.steps as unknown as NestedStep[]);
        const createStep = actionSteps.find(({ type }) => type === 'security.createRuleException')!;

        expect(createStep.with?.rule_id).toBe('{{ inputs.actionInput.rule_id }}');
        expect(createStep.with?.entries).toBe('${{ inputs.actionInput.entries }}');

        const [trigger] = yaml.triggers as unknown as Array<{
          inputs: { properties: Record<string, unknown> };
        }>;
        const schema = convertJsonSchemaToZod(
          trigger.inputs.properties.actionInput as Parameters<typeof convertJsonSchemaToZod>[0]
        );
        const base = { rule_id: 'r', name: 'n', description: 'd' };
        const accepts = (entries: unknown) => schema.safeParse({ ...base, entries }).success;

        expect(accepts([{ field: 'user.name', operator: 'is', value: 'svc' }])).toBe(true);
        expect(accepts([{ field: 'host.name', operator: 'is_one_of', values: ['a'] }])).toBe(true);
        expect(accepts([{ field: 'a.b', operator: 'exists' }])).toBe(true);
        expect(accepts([{ field: 'user.name', operator: 'is' }])).toBe(false);
        expect(accepts([{ field: 'user.name', operator: 'bogus', value: 'x' }])).toBe(false);
        expect(accepts([])).toBe(false);
        // Only `${{ }}` keeps objects; `{{ }}` renders a string.
        expect(
          accepts('${{ steps.bound_exception_entries.output.entries_json | json_parse }}')
        ).toBe(false);
      });

      // The action ran inside the gate, so the patched rule is not visible here; the
      // attachment refresh re-reads it by saved-object id, the same id fetch_rule used,
      // so a rule deleted and recreated under the same signature 404s instead of matching.
      it('re-reads the applied rule to refresh the attachment', () => {
        const fetches = reviewSteps.filter(({ name }) =>
          ['fetch_rule', 'refetch_rule'].includes(name)
        );
        const refetch = reviewSteps.find(({ name }) => name === 'refetch_rule')!;
        const refresh = reviewSteps.find(({ name }) => name === 'refresh_rule_attachment')!;

        expect(fetches).toHaveLength(2);
        for (const fetch of fetches) {
          expect(String(fetch.with?.path)).toContain('?id={{ inputs.rule_uuid | url_encode }}');
        }
        expect(refetch.if).toContain(
          'steps.record_proposal_action_decision.output.applied == true'
        );
        expect(refresh.if).toContain('steps.refetch_rule.output.id != null');
        expect(JSON.stringify(refresh.with)).toContain('steps.refetch_rule.output | json');
      });

      // The rule card reads `origin` as the saved-object id, and the agent's edits keep
      // `origin` but drop the ids from `text`. The content comes by value from fetch_rule,
      // so the rule is not read a second time.
      it('links the rule attachment by saved-object id and snapshots fetch_rule', () => {
        const attach = reviewSteps.find(({ name }) => name === 'attach_rule')!;

        expect(attach.with?.type).toBe('security.rule');
        expect(attach.with?.origin).toBe('{{ inputs.rule_uuid }}');
        expect(attach.with?.data).toEqual({
          text: '{{ steps.fetch_rule.output | json }}',
          attachmentLabel: '{{ steps.fetch_rule.output.name }}',
        });
      });

      // One investigation per rule (elastic/security-team#20386): a rule whose tuning
      // proposal expired is harvested again by the next sweep, and `ai.conversation.create`
      // would open a second investigation each time. The route derives the id from the
      // rule, so every review of the rule lands on the same investigation.
      it('finds or opens the rule investigation through the AlertZero route', () => {
        const step = reviewSteps.find(({ name }) => name === 'find_or_create_investigation')!;

        expect(step.type).toBe('kibana.request');
        expect(step.with?.method).toBe('POST');
        expect(step.with?.path).toBe(
          `/s/{{ workflow.spaceId }}${ALERTZERO_FIND_OR_CREATE_INVESTIGATION_URL}`
        );
        expect(step.with?.body).toEqual(
          expect.objectContaining({
            workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
            subjectId: '{{ inputs.rule_uuid }}',
            workflowExecutionId: '{{ execution.id }}',
          })
        );
        expect(step).not.toHaveProperty('on-failure');
        expect(reviewSteps.map(({ type }) => type)).not.toContain('ai.conversation.create');

        const resumed = reviewSteps.find(({ name }) => name === 'post_resumed')!;
        expect(resumed.type).toBe('ai.conversation.add_user_message');
        expect(resumed.if).toContain('steps.find_or_create_investigation.output.created != true');
        expect(resumed['on-failure']).toEqual({ continue: true });
        // A reopened Investigation was closed by a decision, so the note must not claim
        // the earlier review reached none.
        const note = String(resumed.with?.message);
        expect(note).toContain('steps.find_or_create_investigation.output.reopened == true');
        expect(note).toContain('closed this investigation');
        expect(note).toContain('reached no applied decision');
      });

      // No agent runs in the investigation to reference an attachment, so without
      // `render_inline` the analyst only finds these in the attachment list.
      it.each([
        'attach_rule',
        'resume_rule_attachment',
        'readd_rule_attachment',
        'refresh_rule_attachment',
        'attach_exception',
        'attach_alerts',
        'resume_alerts_attachment',
        'readd_alerts_attachment',
      ])('renders %s inline in the investigation', (stepName) => {
        const step = reviewSteps.find(({ name }) => name === stepName)!;

        expect(step.with?.render_inline).toBe(true);
        expect(step.with?.conversation_id).toBe(
          '{{ steps.find_or_create_investigation.output.investigationConversationId }}'
        );
        expect(step['on-failure']).toEqual({ continue: true });
      });

      // The card previews the same item the action creates, but its historical
      // description must not claim that a still-pending or dismissed item was added.
      it('attaches the proposed exception with lifecycle-neutral wording', () => {
        const attach = reviewSteps.find(({ name }) => name === 'attach_exception')!;
        const propose = reviewSteps.find(({ name }) => name === 'propose_exception')!;
        const {
          rule_id: ruleId,
          expected_revision: expectedRevision,
          description: actionDescription,
          ...exceptionItem
        } = (propose.with?.inputs as { actionInput: Record<string, unknown> }).actionInput;

        expect(attach.type).toBe('ai.attachment.add');
        expect(attach.with?.type).toBe('security.exception');
        expect(attach.with?.data).toEqual({
          ...exceptionItem,
          description:
            'Exception proposed by the rule tuning workflow after reviewing {{ inputs.fp_count }} false-positive alerts.',
        });
        expect(ruleId).toBe('{{ inputs.rule_uuid }}');
        expect(expectedRevision).toBe('${{ steps.fetch_rule.output.revision }}');
        expect(actionDescription).toBe(
          'Added by the rule tuning workflow after {{ inputs.fp_count }} false positives were reviewed.'
        );
        expect(reviewSteps.indexOf(attach)).toBeLessThan(reviewSteps.indexOf(propose));
      });

      // A resumed review lands on the Investigation an earlier review attached to under
      // the same fixed ids, so the add fails on the earlier copy. The resume steps then
      // update that copy with this review's rule and alerts, and the post-tuning refresh
      // accepts any writer. The add still runs first so an Investigation whose earlier
      // review failed to attach gets the attachment on the next review. A copy the
      // analyst removed keeps its id and refuses the update, and no step can restore
      // it, so a third step adds this review's copy under an id of its own.
      it.each([
        ['attach_rule', 'resume_rule_attachment', 'readd_rule_attachment', 'tuned-rule'],
        ['attach_alerts', 'resume_alerts_attachment', 'readd_alerts_attachment', 'fp-alerts'],
      ])(
        'updates %s on a resumed review through %s, or re-adds it through %s',
        (addName, resumeName, readdName, attachmentId) => {
          const add = reviewSteps.find(({ name }) => name === addName)!;
          const resume = reviewSteps.find(({ name }) => name === resumeName)!;
          const readd = reviewSteps.find(({ name }) => name === readdName)!;

          expect(add.if).not.toContain('created');
          expect(resume.type).toBe('ai.attachment.update');
          expect(resume.if).toContain('steps.find_or_create_investigation.output.created != true');
          expect(resume.if).toContain(`steps.${addName}.error != null`);
          expect(resume.if).toContain(`steps.${addName}.error.message contains 'already exists'`);
          expect(resume.with?.attachment_id).toBe(attachmentId);
          expect(resume.with?.data).toEqual(add.with?.data);
          expect(resume.with?.description).toBe(add.with?.description);
          expect(reviewSteps.indexOf(resume)).toBe(reviewSteps.indexOf(add) + 1);

          expect(readd.type).toBe('ai.attachment.add');
          expect(readd.if).toContain(`steps.${resumeName}.error != null`);
          expect(readd.if).toContain(`steps.${resumeName}.error.message contains 'deleted'`);
          expect(readd.with?.id).toBe(`${attachmentId}-{{ execution.id }}`);
          expect(readd.with?.type).toBe(add.with?.type);
          expect(readd.with?.origin).toBe(add.with?.origin);
          expect(readd.with?.data).toEqual(add.with?.data);
          expect(readd.with?.description).toBe(add.with?.description);
          expect(reviewSteps.indexOf(readd)).toBe(reviewSteps.indexOf(resume) + 1);
        }
      );

      it('refreshes the rule attachment whichever step wrote it', () => {
        const written = reviewSteps.find(({ name }) => name === 'rule_attachment_written')!;
        const refresh = reviewSteps.find(({ name }) => name === 'refresh_rule_attachment')!;

        expect(written.type).toBe('data.set');
        expect(String(written.with?.written)).toContain(
          'steps.attach_rule.output.attachment_id != null'
        );
        expect(String(written.with?.written)).toContain(
          'steps.resume_rule_attachment.output.attachment_id != null'
        );
        expect(String(written.with?.written)).toContain(
          'steps.readd_rule_attachment.output.attachment_id != null'
        );
        // The refresh writes to the card this review wrote: the per-run copy when the
        // fixed one had been deleted, else the fixed one.
        expect(written.with?.attachment_id).toBe(
          "{{ steps.readd_rule_attachment.output.attachment_id | default: 'tuned-rule' }}"
        );
        expect(refresh.with?.attachment_id).toBe(
          '{{ steps.rule_attachment_written.output.attachment_id }}'
        );
        expect(refresh.if).toContain('steps.rule_attachment_written.output.written == true');
        expect(refresh.if).not.toContain('steps.attach_rule.error');
        expect(reviewSteps.indexOf(written)).toBeLessThan(reviewSteps.indexOf(refresh));
      });

      // The proposal text no longer links alert ids. The attachment takes the
      // first 20, which is the most `security.alerts` accepts.
      it('attaches the first 20 false-positive alerts', () => {
        const attach = reviewSteps.find(({ name }) => name === 'attach_alerts')!;

        expect(review.consts?.alerts_per_attachment).toBe(20);
        expect(attach.type).toBe('ai.attachment.add');
        expect(attach.with?.type).toBe('security.alerts');
        expect(attach.with?.id).toBe('fp-alerts');
        expect((attach.with?.data as { alertIds?: string }).alertIds).toBe(
          '${{ inputs.alert_ids | slice: 0, consts.alerts_per_attachment }}'
        );
        expect(reviewSteps.indexOf(attach)).toBeGreaterThan(
          reviewSteps.findIndex(({ name }) => name === 'attach_rule')
        );
      });

      // Both backtests run inside one preview worker execution, and the proposal
      // gates are the only other children: one synchronous child per wake-up cycle
      // is safe, while two consecutive child calls share one immediate-resume slot
      // and can strand the review in waiting_for_child. Each gate resumes the run
      // before the next child executes, so each cycle holds exactly one child.
      it('backtests both queries through a single preview worker run', () => {
        const children = reviewSteps.filter(({ type }) => type === 'workflow.execute');

        expect(children.map(({ name }) => name)).toEqual([
          'propose_entry',
          'run_previews',
          'propose_query',
          'propose_risk_score',
          'propose_exception',
          'propose_threshold',
          'propose_schedule',
          'propose_manual',
          // Runs after the gate resumed the run, like the coverage review's notes.
          'note_action_failed',
        ]);
        const [, previews] = children;
        expect(previews.with?.['workflow-id']).toBe(ALERTZERO_RULE_PREVIEW_WORKFLOW_ID);

        const previewInputs = previews.with?.inputs as Record<
          string,
          Record<string, string> | string
        >;
        const previewBody = previewInputs.preview_body as Record<string, string>;
        const proposedBody = previewInputs.proposed_body as Record<string, string>;
        expect(previewBody.query).toBe('{{ steps.fetch_rule.output.query }}');
        expect(previewBody.filters).toBe(
          '${{ steps.fetch_rule.output.filters | default: consts.no_items }}'
        );
        // Only the query arm previews the proposed query; exception, threshold and
        // schedule keep the rule's own query and change filters, threshold or schedule.
        expect(proposedBody.query).toContain(
          "{% if steps.diagnose_rule.output.structured_output.change_type == 'query' %}{{ steps.diagnose_rule.output.structured_output.proposed_query }}"
        );
        expect(proposedBody.query).toContain(
          '{% else %}{{ steps.fetch_rule.output.query }}{% endif %}'
        );
        expect(proposedBody.filters).toContain('steps.build_exception_filter.output.filters');
        expect(proposedBody.filters).toContain('| default: steps.fetch_rule.output.filters');
      });

      // The backtest informs the analyst but never decides whether the edit-rule
      // action is offered: an inconclusive preview is reported in the proposal text.
      it('reports an inconclusive backtest without withholding the action', () => {
        const action = reviewSteps.find(({ name }) => name === 'propose_query')!;
        const backtest = reviewSteps.find(({ name }) => name === 'describe_backtest')!;
        const comment = String((backtest.with as Record<string, string>).text);

        expect(String(action.if)).not.toContain('record_preview_outcome');
        expect(comment).toContain('if steps.can_preview_query_change.output.supported');
        expect(comment).toContain('inconclusive');
        // The unbacktested branch must not promise a manual handoff. The query arm
        // carries the edit-rule action whether or not the preview ran, so approving
        // applies the change and the alerts are tagged applied, not acknowledged.
        expect(comment).toContain('Approving still applies the proposed change');
        expect(comment).not.toContain('not previewed or applied automatically');
        expect(comment).not.toContain('marks these alerts acknowledged');
      });

      // The unbacktested branch names the one reason that applies, so a threshold
      // rule with a query change is not told it is the wrong rule type.
      it.each([
        ['saved_query', 'query', 'does not support saved query rules or machine learning rules'],
        [
          'machine_learning',
          'query',
          'does not support saved query rules or machine learning rules',
        ],
        ['esql', 'exception', 'an ES|QL rule has no place for one'],
        ['query', 'exception', 'could not convert the proposed exception into a preview filter'],
        ['query', 'threshold', 'does not support this change on a query rule'],
      ])(
        'explains why a %s rule with a %s change has no backtest',
        async (type, changeType, reason) => {
          const backtest = reviewSteps.find(({ name }) => name === 'describe_backtest')!;
          const comment = String((backtest.with as Record<string, string>).text);

          const rendered = await createWorkflowLiquidEngine().parseAndRender(comment, {
            inputs: {},
            consts: {},
            steps: {
              fetch_rule: { output: { type, name: 'r', id: 'id' } },
              diagnose_rule: { output: { structured_output: { change_type: changeType } } },
              can_preview_query_change: { output: { supported: false } },
            },
          });

          expect(rendered).toContain('No backtest is available for this change.');
          expect(rendered).toContain(reason);
          expect(rendered).toContain('Approving still applies the proposed change');
        }
      );

      // The diagnosis schema leaves its title unbounded and the proposal step
      // rejects anything longer, so an unbounded forward fails the whole review.
      it('bounds the proposal title to what the proposal step accepts', async () => {
        const compose = reviewSteps.find(({ name }) => name === 'compose_proposal')!;
        const title = String((compose.with as Record<string, string>).title);

        const rendered = await createWorkflowLiquidEngine().parseAndRender(title, {
          steps: {
            diagnose_rule: { output: { structured_output: { title: 'T'.repeat(900) } } },
          },
        });

        expect(rendered.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
      });

      // Appended as a user message so the note does not run the investigation agent. A
      // step rather than the journal note workflow keeps the proposal gate the only
      // synchronous child in its wake-up cycle.
      it.each([
        ['post_fp_pattern', '{{ steps.diagnose_rule.output.structured_output.fp_pattern }}'],
        ['post_reasoning', '{{ steps.diagnose_rule.output.structured_output.reasoning }}'],
      ])('posts %s to the investigation without running the agent', (stepName, field) => {
        const note = reviewSteps.find(({ name }) => name === stepName)!;
        const input = note.with as Record<string, string>;

        expect(note.type).toBe('ai.conversation.add_user_message');
        expect(note.if).toContain(
          'steps.find_or_create_investigation.output.investigationConversationId != null'
        );
        expect(note['on-failure']).toEqual({ continue: true });
        expect(input.conversation_id).toBe(
          '{{ steps.find_or_create_investigation.output.investigationConversationId }}'
        );
        expect(input.author_name).toBe('{{ consts.author_name }}');
        expect(input.message).toContain(field);
        expect(reviewSteps.indexOf(note)).toBeLessThan(
          reviewSteps.findIndex(({ name }) => name === 'compose_proposal')
        );
      });

      // The proposal only carries a note when that post did not land, so a failed
      // post cannot drop it from everything the analyst sees.
      it.each([
        ['reasoning', 'post_reasoning', '**Reasoning**', '1. Unique reasoning', 'reasoning'],
        [
          'false positive pattern',
          'post_fp_pattern',
          '**False positive pattern**',
          'svc_backup on backup-01',
          'fp_pattern',
        ],
      ])(
        'keeps the %s in the proposal only when the note failed',
        (_label, stepName, heading, text, field) => {
          const compose = reviewSteps.find(({ name }) => name === 'compose_proposal')!;
          const commentTemplate = String((compose.with as Record<string, string>).comment);
          const render = (step: Record<string, unknown>) =>
            createWorkflowLiquidEngine().parseAndRenderSync(commentTemplate, {
              inputs: { fp_count: 2, alert_ids: ['a', 'b'] },
              steps: {
                diagnose_rule: {
                  output: { structured_output: { change_type: 'manual', [field]: text } },
                },
                [stepName]: step,
              },
            });

          const landed = render({});
          const failed = render({ error: { message: 'boom' } });

          expect(landed.includes(heading)).toBe(false);
          expect(landed.includes(text)).toBe(false);
          expect(failed.includes(heading)).toBe(true);
          expect(failed.includes(text)).toBe(true);
        }
      );

      it('leaves the investigation link and the recommended action out of the proposals', () => {
        const entry = reviewSteps.find(({ name }) => name === 'propose_entry')!;
        const compose = reviewSteps.find(({ name }) => name === 'compose_proposal')!;
        const entryComment = String((entry.with?.inputs as { comment: string }).comment);
        const proposalComment = String((compose.with as Record<string, string>).comment);

        expect(entryComment).not.toContain('investigation_line');
        expect(proposalComment).not.toContain('investigation_line');
        expect(proposalComment).not.toContain('Recommended action');
      });

      // A skipped step renders as nil, so `nil == 'succeeded'` is false and the
      // step that ran decides alone. A dismissal always carries `status: no_action`.
      it.each([
        ['query applied', 'propose_query', 'succeeded', 'approved', true, false],
        ['settings applied', 'propose_risk_score', 'succeeded', 'approved', true, false],
        ['exception applied', 'propose_exception', 'succeeded', 'approved', true, false],
        ['query dismissed', 'propose_query', 'no_action', 'dismissed', false, true],
        ['settings dismissed', 'propose_risk_score', 'no_action', 'dismissed', false, true],
        ['exception dismissed', 'propose_exception', 'no_action', 'dismissed', false, true],
        ['manual approved', 'propose_manual', 'no_action', 'approved', false, false],
        ['manual dismissed', 'propose_manual', 'no_action', 'dismissed', false, true],
        ['nobody answered, gate expired', 'propose_query', 'expired', '', false, false],
        ['nothing proposed', 'none', '', '', false, false],
      ])(
        'derives applied and dismissed from whichever proposal ran: %s',
        (_scenario, whichStep, status, decisionValue, expectApplied, expectDismissed) => {
          const decision = reviewSteps.find(
            ({ name }) => name === 'record_proposal_action_decision'
          )!;
          const flags = decision.with as Record<string, string>;
          const steps: Record<string, unknown> =
            whichStep === 'none'
              ? {}
              : { [whichStep]: { output: { status, decision: decisionValue } } };
          const evaluate = (expr: string) =>
            createWorkflowLiquidEngine().evalValueSync(String(expr).trim().slice(3, -2).trim(), {
              steps,
            });

          expect(evaluate(flags.applied)).toBe(expectApplied);
          expect(evaluate(flags.dismissed)).toBe(expectDismissed);
        }
      );

      // A partial or timed-out alert count would understate a backtest, so the
      // preview worker must fail its verdict instead of reporting a low number.
      it('fails preview verdicts on partial counts', () => {
        const preview = parse(getManagedYaml(ALERTZERO_RULE_PREVIEW_WORKFLOW_ID)) as WorkflowYaml;
        const previewSteps = flattenSteps(preview.steps as unknown as NestedStep[]);
        const counts = previewSteps.filter(({ type }) => type === 'elasticsearch.search');
        const emit = previewSteps.find(({ name }) => name === 'emit_result')!;
        const emitInput = JSON.stringify(emit.with);

        expect(counts).toHaveLength(2);
        for (const count of counts) {
          expect(count.with?.allow_partial_search_results).toBe(false);
        }
        for (const verdict of ['succeeded', 'proposed_succeeded']) {
          expect(String((emit.with as Record<string, string>)[verdict])).toContain(
            'timed_out == false'
          );
        }
        expect(emitInput).toContain('_shards.failed == 0');
      });

      // An EQL sequence writes one building-block alert per matched event next to the
      // sequence alert. The sweep leaves those out when it counts false positives, so
      // the backtest counts the same way or a two-event sequence reads as three alerts.
      it('leaves EQL sequence members out of both preview counts', () => {
        const preview = parse(getManagedYaml(ALERTZERO_RULE_PREVIEW_WORKFLOW_ID)) as WorkflowYaml;
        const previewSteps = flattenSteps(preview.steps as unknown as NestedStep[]);
        const counts = previewSteps.filter(({ type }) => type === 'elasticsearch.search');

        expect(counts).toHaveLength(2);
        for (const count of counts) {
          const query = count.with?.query as {
            bool: { filter: unknown[]; must_not: unknown[] };
          };
          expect(query.bool.filter).toEqual([
            { term: { 'kibana.alert.rule.uuid': expect.stringContaining('previewId') } },
          ]);
          expect(query.bool.must_not).toEqual([{ exists: { field: 'kibana.alert.group.index' } }]);
        }
      });

      // The preview runs as the worker's service account, which reads a fixed set of
      // index patterns. An index outside them is invisible to the preview, which then
      // reports zero alerts, so the worker asks first and names what it cannot read.
      it('skips both previews when the running identity cannot read a rule index', () => {
        const preview = parse(getManagedYaml(ALERTZERO_RULE_PREVIEW_WORKFLOW_ID)) as WorkflowYaml;
        const previewSteps = flattenSteps(preview.steps as unknown as NestedStep[]);
        const byName = (name: string) => previewSteps.find((step) => step.name === name)!;
        const probe = byName('probe_privileges');
        const emit = byName('emit_result').with as Record<string, string>;

        expect(probe.type).toBe('elasticsearch.request');
        expect(probe.with?.path).toBe('/_security/user/_has_privileges');
        expect(String(probe.if)).toContain('steps.checkable_indices.output.csv != blank');

        // `-name` entries exclude indices from the search and are not index names the
        // identity could hold a privilege on, so they stay out of the probe. So do
        // `cluster:name` entries: `_has_privileges` checks local grants only and
        // answers false for a remote pattern the role holds through `remote_indices`.
        // A `::failures` selector is stripped, as the API rejects any name carrying one.
        const csvOf = (indices: unknown) =>
          createWorkflowLiquidEngine().parseAndRenderSync(
            String((byName('checkable_indices').with as Record<string, string>).csv),
            { inputs: { indices } }
          );
        const namesOf = (csv: string) =>
          resolveExpression(
            (probe.with?.body as { index: Array<{ names: string }> }).index[0].names,
            { steps: { checkable_indices: { output: { csv } } } }
          );
        expect(
          namesOf(
            csvOf([
              'logs-*',
              '-*elastic-cloud-logs-*',
              'remote1:logs-*',
              '*:logs-*',
              'remote1:logs-*::failures',
              '<logs-acme.{now/d}>',
              'custom-edr-*',
              'custom-edr-*::failures',
            ])
          )
        ).toEqual(['logs-*', 'custom-edr-*', 'custom-edr-*']);
        expect(csvOf(['-*elastic-cloud-logs-*'])).toBe('');
        expect(csvOf(['remote1:logs-*'])).toBe('');
        expect(csvOf(['<logs-acme.{now/d}>'])).toBe('');
        expect(namesOf(csvOf(['logs-*::data']))).toEqual(['logs-*']);
        expect(csvOf(undefined)).toBe('');
        for (const name of ['preview_rule', 'preview_proposed']) {
          expect(String(byName(name).if)).toContain(
            'steps.collect_unreadable_indices.output.unreadable_indices == blank'
          );
        }
        for (const verdict of ['succeeded', 'proposed_succeeded']) {
          expect(emit[verdict]).toContain('unreadable_indices == blank');
        }

        const steps = {
          probe_privileges: {
            output: { index: { 'logs-*': { read: true }, 'custom-edr-*': { read: false } } },
          },
        };
        const unreadable = createWorkflowLiquidEngine().parseAndRenderSync(
          String(
            (byName('collect_unreadable_indices').with as Record<string, string>).unreadable_indices
          ),
          { steps }
        );
        expect(
          createWorkflowLiquidEngine().parseAndRenderSync(emit.unreadable_indices, {
            steps: { collect_unreadable_indices: { output: { unreadable_indices: unreadable } } },
          })
        ).toBe('custom-edr-*');
        expect(
          createWorkflowLiquidEngine().parseAndRenderSync(
            String(
              (byName('collect_unreadable_indices').with as Record<string, string>)
                .unreadable_indices
            ),
            { steps: {} }
          )
        ).toBe('');
      });

      // A rule whose patterns match no index the identity can see is only a warning
      // to the preview API, which still answers 200 with zero alerts. That has to
      // fail the verdict like an error, or "0 → 0" reads as a real result.
      it('fails a preview whose index patterns matched nothing', () => {
        const preview = parse(getManagedYaml(ALERTZERO_RULE_PREVIEW_WORKFLOW_ID)) as WorkflowYaml;
        const previewSteps = flattenSteps(preview.steps as unknown as NestedStep[]);
        const byName = (name: string) => previewSteps.find((step) => step.name === name)!;
        const emit = byName('emit_result').with as Record<string, string>;
        const warning =
          'Unable to find matching indices for rule r. This warning will persist until one of the following occurs: a matching index is created or the rule is disabled.';
        const errorsOf = (step: string, source: string, logs: unknown[]) =>
          createWorkflowLiquidEngine().parseAndRenderSync(
            String((byName(step).with as Record<string, string>).error_text),
            { steps: { [source]: { output: { logs } } } }
          );

        for (const [step, source, flag] of [
          ['collect_errors', 'preview_rule', 'no_matching_indices'],
          ['collect_proposed_errors', 'preview_proposed', 'proposed_no_matching_indices'],
        ]) {
          const skipped = errorsOf(step, source, [{ errors: [], warnings: [warning] }]);
          expect(skipped).toContain('Unable to find matching indices');
          expect(
            resolveExpression(emit[flag], {
              steps: { [step]: { output: { error_text: skipped } } },
            })
          ).toBe(true);

          const benign = errorsOf(step, source, [
            { errors: [], warnings: ['Disabled actions: a'] },
          ]);
          expect(benign).toBe('');
          expect(
            resolveExpression(emit[flag], { steps: { [step]: { output: { error_text: benign } } } })
          ).toBe(false);
        }
      });

      // An invocation that stops at max_signals still counts, but the count is a floor.
      // The verdict stays valid; the flag lets the proposal say "at least".
      it('flags a preview that stopped at the alert limit without failing it', () => {
        const preview = parse(getManagedYaml(ALERTZERO_RULE_PREVIEW_WORKFLOW_ID)) as WorkflowYaml;
        const previewSteps = flattenSteps(preview.steps as unknown as NestedStep[]);
        const byName = (name: string) => previewSteps.find((step) => step.name === name)!;
        const emit = byName('emit_result').with as Record<string, string>;
        const warning =
          'This rule reached the maximum alert limit for the rule execution. Some alerts were not created.';

        for (const [step, source, flag] of [
          ['collect_errors', 'preview_rule', 'alert_limit_reached'],
          ['collect_proposed_errors', 'preview_proposed', 'proposed_alert_limit_reached'],
        ]) {
          const collect = byName(step).with as Record<string, string>;
          const render = (logs: unknown[]) =>
            createWorkflowLiquidEngine().parseAndRenderSync(String(collect.limit_reached), {
              steps: { [source]: { output: { logs } } },
            });

          const capped = render([
            { errors: [], warnings: [] },
            { errors: [], warnings: [warning] },
          ]);
          expect(capped).toBe('true');
          expect(
            resolveExpression(emit[flag], {
              steps: { [step]: { output: { limit_reached: capped } } },
            })
          ).toBe(true);
          expect(
            resolveExpression(emit[flag], {
              steps: {
                [step]: { output: { limit_reached: render([{ errors: [], warnings: [] }]) } },
              },
            })
          ).toBe(false);
        }
        expect(emit.succeeded).not.toContain('limit_reached');
        expect(emit.proposed_succeeded).not.toContain('limit_reached');
      });

      it('marks capped counts as a floor and never claims a reduction from one', async () => {
        const backtest = reviewSteps.find(({ name }) => name === 'describe_backtest')!;
        const comment = String((backtest.with as Record<string, string>).text);
        const report = reviewSteps.find(({ name }) => name === 'report_review_completed')!
          .with as Record<string, string>;
        const outcome = (limits: Record<string, boolean>) => ({
          current_succeeded: true,
          current_is_aborted: false,
          current_alert_count: 200,
          proposed_succeeded: true,
          proposed_is_aborted: false,
          proposed_alert_count: 120,
          ...limits,
        });

        const rendered = await createWorkflowLiquidEngine().parseAndRender(comment, {
          inputs: {},
          consts: {},
          steps: {
            fetch_rule: { output: { type: 'query', name: 'r', id: 'id', max_signals: 100 } },
            diagnose_rule: { output: { structured_output: { change_type: 'query' } } },
            can_preview_query_change: { output: { supported: true } },
            record_preview_outcome: {
              output: outcome({ current_limit_reached: true, proposed_limit_reached: true }),
            },
          },
        });
        expect(rendered).toContain('Alerts with the current rule: at least 200');
        expect(rendered).toContain('Alerts with the proposed change: at least 120');
        expect(rendered).toContain('maximum alerts per execution (100)');

        const reduced = (limits: Record<string, boolean>) =>
          resolveExpression(report.backtest_reduced_alerts, {
            steps: { record_preview_outcome: { output: outcome(limits) } },
          });
        expect(reduced({})).toBe(true);
        expect(reduced({ current_limit_reached: true })).toBe(true);
        expect(reduced({ proposed_limit_reached: true })).toBe(false);
      });

      // The rule's `index`, plus `threat_index` for indicator match. An ES|QL rule
      // names its indices in the query, so it has none to check. A rule with a data
      // view searches the view and ignores its own `index`, so that is left out too;
      // the threat index is searched either way.
      it('hands the preview worker the indices the rule reads', () => {
        const probe = reviewSteps.find(({ name }) => name === 'probe_indices')!;
        const previews = reviewSteps.find(({ name }) => name === 'run_previews')!;
        const indices = (previews.with?.inputs as Record<string, unknown>).indices;
        const resolve = (rule: Record<string, unknown>) => {
          const context = { consts: { no_items: [] }, steps: { fetch_rule: { output: rule } } };
          const probed = resolveExpression(probe.if, context)
            ? { output: { index: resolveExpression(probe.with?.index, context) } }
            : {};
          return resolveExpression(indices, {
            ...context,
            steps: { ...context.steps, probe_indices: probed },
          });
        };

        expect(resolve({ index: ['logs-*', 'custom-edr-*'], threat_index: ['ti-*'] })).toEqual([
          'logs-*',
          'custom-edr-*',
          'ti-*',
        ]);
        expect(resolve({ index: ['custom-edr-*'] })).toEqual(['custom-edr-*']);
        expect(resolve({ type: 'esql', query: 'FROM custom-edr-*' })).toEqual([]);
        expect(resolve({ data_view_id: 'dv', index: ['legacy-*'] })).toEqual([]);
        expect(
          resolve({ data_view_id: 'dv', index: ['legacy-*'], threat_index: ['ti-*'] })
        ).toEqual(['ti-*']);
      });

      it.each([
        [
          'the worker cannot read a rule index',
          { unreadable_indices: 'custom-edr-*', no_matching_indices: false },
          'cannot read these rule indices: `custom-edr-*`',
        ],
        [
          'no index the worker can read matches the rule',
          { unreadable_indices: '', no_matching_indices: true },
          'no index the Rule Tuning worker can read matches the rule',
        ],
      ])('says why the backtest did not run when %s', async (_scenario, outcome, reason) => {
        const backtest = reviewSteps.find(({ name }) => name === 'describe_backtest')!;
        const comment = String((backtest.with as Record<string, string>).text);

        const rendered = await createWorkflowLiquidEngine().parseAndRender(comment, {
          inputs: {},
          consts: {},
          steps: {
            fetch_rule: { output: { type: 'query', name: 'r', id: 'id' } },
            diagnose_rule: { output: { structured_output: { change_type: 'query' } } },
            can_preview_query_change: { output: { supported: true } },
            record_preview_outcome: {
              output: { ...outcome, current_succeeded: false, proposed_succeeded: false },
            },
          },
        });

        expect(rendered).toContain('The backtest did not run');
        expect(rendered).toContain(reason);
        expect(rendered).not.toContain('The backtest ran');
        expect(rendered).not.toContain('Alerts with the current rule');
        expect(rendered).toContain('Approving still applies the proposed change');
      });

      // Data view, timestamp override and alert suppression are passed through to
      // both preview bodies instead of excluding the rule from the backtest.
      it('previews rules with a data view, timestamp override or alert suppression', () => {
        const support = reviewSteps.find(({ name }) => name === 'can_preview_query_change')!;
        expect(String(support.with?.supported)).not.toContain('data_view_id');
        expect(String(support.with?.supported)).not.toContain('timestamp_override');
        expect(String(support.with?.supported)).not.toContain('alert_suppression');

        const previewStep = reviewSteps.find(({ name }) => name === 'run_previews')!;
        const bodies = previewStep.with?.inputs as Record<string, Record<string, string>>;
        for (const body of [bodies.preview_body, bodies.proposed_body]) {
          expect(body.data_view_id).toBe('${{ steps.fetch_rule.output.data_view_id }}');
          expect(body.timestamp_override).toBe('${{ steps.fetch_rule.output.timestamp_override }}');
          expect(body.timestamp_override_fallback_disabled).toBe(
            '${{ steps.fetch_rule.output.timestamp_override_fallback_disabled }}'
          );
          expect(body.alert_suppression).toBe('${{ steps.fetch_rule.output.alert_suppression }}');
        }
        expect(String(support.with?.supported)).toContain(
          "steps.diagnose_rule.output.structured_output.change_type == 'query'"
        );
        expect(String(support.with?.supported)).toContain(
          "steps.fetch_rule.output.type == 'query'"
        );

        const previews = reviewSteps.find(({ name }) => name === 'run_previews')!;
        expect(String(previews.if)).toContain(
          'steps.can_preview_query_change.output.supported == true'
        );
      });

      // The gate is a hand-written table of rule type by change type, evaluated here
      // rather than string-matched so a dropped or misspelled cell fails the test.
      // Saved query rules carry no inline query and machine learning rules none at
      // all; an exception cannot be previewed on an ES|QL rule, which has no filters.
      describe('backtest gate', () => {
        const evaluateGate = (
          type: string,
          changeType: string,
          exceptionFilter: { error: null; output: { filters: unknown[] } } | { error: string }
        ) => {
          const support = reviewSteps.find(({ name }) => name === 'can_preview_query_change')!;
          const expression = String(support.with?.supported).trim().slice(3, -2).trim();
          return createWorkflowLiquidEngine().evalValueSync(expression, {
            steps: {
              fetch_rule: { error: null, output: { type, enabled: true } },
              diagnose_rule: { output: { structured_output: { change_type: changeType } } },
              build_exception_filter: exceptionFilter,
            },
          });
        };
        const builtFilter = { error: null, output: { filters: [{ bool: {} }] } };

        it.each([
          ['query', { query: true, exception: true, threshold: false, schedule: true }],
          ['eql', { query: true, exception: true, threshold: false, schedule: true }],
          ['esql', { query: true, exception: false, threshold: false, schedule: true }],
          ['new_terms', { query: true, exception: true, threshold: false, schedule: true }],
          ['threat_match', { query: true, exception: true, threshold: false, schedule: true }],
          ['threshold', { query: true, exception: true, threshold: true, schedule: true }],
          ['saved_query', { query: false, exception: false, threshold: false, schedule: false }],
          [
            'machine_learning',
            { query: false, exception: false, threshold: false, schedule: false },
          ],
        ])('decides each change type on a %s rule', (type, expected) => {
          for (const [changeType, supported] of Object.entries(expected)) {
            expect([changeType, evaluateGate(type, changeType, builtFilter)]).toEqual([
              changeType,
              supported,
            ]);
          }
        });

        it.each(['risk_score', 'manual'])('never previews a %s change', (changeType) => {
          expect(evaluateGate('query', changeType, builtFilter)).toBe(false);
        });

        // Falling back to the rule's own filters would backtest the unchanged rule.
        it('withholds the exception backtest when the filter was not built', () => {
          expect(evaluateGate('query', 'exception', { error: 'boom' })).toBe(false);
          expect(
            evaluateGate('query', 'exception', {
              error: null,
              output: { filters: null as unknown as unknown[] },
            })
          ).toBe(false);
        });
      });

      it('bounds direct review inputs', () => {
        const [trigger] = review.triggers as unknown as Array<{
          inputs: { properties: Record<string, Record<string, unknown>> };
        }>;
        const { properties } = trigger.inputs;

        expect(properties.rule_uuid).toEqual(expect.objectContaining({ maxLength: 512 }));
        expect(properties.alert_ids).toEqual(
          expect.objectContaining({ minItems: 1, maxItems: 100 })
        );
        expect(properties.analysis_window_days).toEqual(
          expect.objectContaining({ minimum: 1, maximum: 30 })
        );
        expect(properties.preview_invocation_count).toEqual(
          expect.objectContaining({ minimum: 1, maximum: 10 })
        );
      });

      describe('diagnosis schema and exception caps', () => {
        const diagnose = reviewSteps.find(({ name }) => name === 'diagnose_rule')!;
        const diagnosisSchema = (diagnose.with as Record<string, unknown>).schema as {
          type?: string;
          oneOf: Array<{ properties: Record<string, any> }>;
        };
        const exceptionBranch = diagnosisSchema.oneOf.find(
          ({ properties }) => properties.change_type?.const === 'exception'
        )!;
        const bound = reviewSteps.find(({ name }) => name === 'bound_exception_entries')!;
        const consts = review.consts as Record<string, number>;

        const collectKeys = (node: unknown, key: string): unknown[] =>
          node && typeof node === 'object'
            ? Object.entries(node).flatMap(([k, v]) => [
                ...(k === key ? [v] : []),
                ...collectKeys(v, key),
              ])
            : [];

        const runBound = (entries: unknown[]): Array<Record<string, unknown>> => {
          const rendered = createWorkflowLiquidEngine().parseAndRenderSync(
            String((bound.with as Record<string, string>).entries_json),
            {
              consts,
              steps: {
                diagnose_rule: { output: { structured_output: { exception_entries: entries } } },
              },
            }
          );
          return JSON.parse(rendered);
        };

        // Gemini answers 400 to the schema when either cap is present, so the caps
        // live after parsing instead (see the bound_exception_entries tests below).
        it('sends no maxItems on exception_entries or on any entry values', () => {
          const { exception_entries: entries } = exceptionBranch.properties;
          expect(entries.type).toBe('array');
          expect(entries).not.toHaveProperty('maxItems');
          expect(entries.minItems).toBe(1);
          expect(collectKeys(diagnosisSchema, 'maxItems')).toEqual([5]);
        });

        // Claude rejects an unwrapped root oneOf, so the root must keep its shape for
        // the ai.agent wrap-and-pick behaviour.
        it('keeps the schema root a typeless oneOf', () => {
          expect(diagnosisSchema).not.toHaveProperty('type');
          expect(Array.isArray(diagnosisSchema.oneOf)).toBe(true);
          expect(
            diagnosisSchema.oneOf.map(({ properties }) => properties.change_type.const)
          ).toEqual(
            expect.arrayContaining([
              'exception',
              'query',
              'risk_score',
              'threshold',
              'schedule',
              'manual',
            ])
          );
        });

        it('declares the platform caps as consts', () => {
          expect(consts.max_exception_entries).toBe(100);
          expect(consts.max_exception_values).toBe(1000);
        });

        // bound_exception_entries is a backstop: on overflow, reject_oversized_exception
        // fails the run first, so these truncations are unreachable in a real run.
        it('backstop bound_exception_entries truncates entries at consts.max_exception_entries', () => {
          const oversized = Array.from({ length: consts.max_exception_entries + 25 }, (_, i) => ({
            field: `host.name.${i}`,
            operator: 'is',
            value: `v${i}`,
          }));

          const result = runBound(oversized);

          expect(result).toHaveLength(consts.max_exception_entries);
          expect(result[0]).toEqual(oversized[0]);
          expect(result[result.length - 1]).toEqual(oversized[consts.max_exception_entries - 1]);
        });

        it('backstop bound_exception_entries truncates values at consts.max_exception_values, keeping order', () => {
          const values = Array.from(
            { length: consts.max_exception_values + 40 },
            (_, i) => `v${i}`
          );

          const [entry] = runBound([{ field: 'host.name', operator: 'is_one_of', values }]);

          expect(entry.field).toBe('host.name');
          expect(entry.operator).toBe('is_one_of');
          expect(entry.values).toEqual(values.slice(0, consts.max_exception_values));
        });

        it('passes in-bound entries of every operator shape through unchanged', () => {
          const entries = [
            { field: 'user.name', operator: 'is', value: 'svc "quoted"' },
            { field: 'host.name', operator: 'is_not_one_of', values: ['a', 'b\\c'] },
            { field: 'a.b', operator: 'exists' },
          ];

          expect(runBound(entries)).toEqual(entries);
        });

        it('feeds only the bounded entries to every consumer', () => {
          const raw = 'steps.diagnose_rule.output.structured_output.exception_entries';
          const consumers = reviewSteps.filter(({ with: w }) =>
            JSON.stringify(w ?? {}).includes('bound_exception_entries')
          );
          expect(consumers.map(({ name }) => name)).toEqual(
            expect.arrayContaining([
              'build_exception_filter',
              'attach_exception',
              'propose_exception',
              'describe_exception_change',
            ])
          );
          // check_exception_entries is the overflow gate: it reads the raw entries
          // to fail the run on overflow, before bound_exception_entries normalizes.
          const rawUsers = reviewSteps.filter(
            ({ name, with: w }) =>
              !['bound_exception_entries', 'check_exception_entries'].includes(name) &&
              JSON.stringify(w ?? {}).includes(raw)
          );
          expect(rawUsers.map(({ name }) => name)).toEqual([]);
          expect(bound.if).toContain("change_type == 'exception'");
        });
      });

      // security.setAlertTags declares its inputs as a zod union, so a whole-array
      // template lands the validation error on `with` instead of the templated field
      // and is not recognised as a template. Each tag must be its own list item.
      it('lists tags_to_add item by item, never as one array template', () => {
        for (const step of tagSteps) {
          const tags = step.with?.tags_to_add as string[];
          expect(Array.isArray(tags)).toBe(true);
          for (const tag of tags) {
            expect(tag).toMatch(/^\{\{ consts\.\w+ \}\}$/);
          }
        }
      });

      it('declares one const per decision tag, alongside the reviewed tag the harvest filters', () => {
        expect(review.consts).toEqual(
          expect.objectContaining({
            reviewed_tag: reviewedTag,
            dismissed_tag: 'detection-watch:tuning-dismissed',
            applied_tag: 'detection-watch:tuning-applied',
            acknowledged_tag: 'detection-watch:tuning-acknowledged',
          })
        );

        for (const step of tagSteps) {
          expect(step.with?.tags_to_add).toContain('{{ consts.reviewed_tag }}');
        }
      });

      // The diagnose prompt names a security_solution inline tool by its string id; a
      // skill-side rename would silently degrade the agent back to re-deriving alerts.
      it('pins the get_alerts_by_ids tool id the diagnose prompt depends on', () => {
        const diagnose = reviewSteps.find(({ name }) => name === 'diagnose_rule')!;
        expect(String(diagnose.with?.message)).toContain('investigate-rule.get_alerts_by_ids');
      });

      // The harvested ids are the dataset. A security.alerts query would re-fetch the
      // same alerts through a natural-language round trip and burn agent time.
      it('keeps the diagnosis on the supplied ids instead of querying alerts again', () => {
        const diagnose = reviewSteps.find(({ name }) => name === 'diagnose_rule')!;
        const message = String(diagnose.with?.message);

        expect(message).toContain('do not run the security.alerts queries');
        expect(message).not.toContain('time_window_hours');
      });

      it('does not use redundant proposal classification steps', () => {
        for (const steps of [tuningSteps, reviewSteps]) {
          expect(steps.some(({ name }) => name === 'classify_review')).toBe(false);
          expect(steps.some(({ name }) => name === 'record_apply_path')).toBe(false);
          expect(steps.some(({ name }) => name === 'classify_proposal')).toBe(false);
        }
      });

      // The harvest projects its columns positionally, so reordering KEEP would make the
      // sweep hand some other column to the review as the alert ids.
      it('passes the alert ids from the column position KEEP assigns them', () => {
        const keepClause = harvestQuery
          .split('\n')
          .find((line) => line.trimStart().startsWith('| KEEP'))!;
        const columns = keepClause
          .replace('| KEEP', '')
          .split(',')
          .map((column) => column.trim().replace(/`/g, ''));
        const launch = tuningSteps.find(({ name }) => name === 'run_review')!;
        const launchInputs = launch.with?.inputs as Record<string, string>;

        expect(columns).toContain('alert_ids');
        expect(launchInputs.alert_ids).toContain(`foreach.item.${columns.indexOf('alert_ids')}`);
        for (const step of tagSteps) {
          expect(step.with?.alert_ids).toBe('${{ inputs.alert_ids }}');
        }
      });

      // TOP sorts by the collected value, so plain _id collection has no meaningful
      // order. The harvest collects sortable `timestamp|id` keys and expands them
      // back to plain ids, so alert_ids is exactly the newest-100 set: it grounds
      // the diagnosis and, once tagged, places the reviewed watermark.
      it('keeps only the newest false positives as alert ids', () => {
        expect(harvestQuery).toContain(
          'fp_recency_key = CONCAT(DATE_FORMAT("yyyyMMddHHmmssSSS", @timestamp), "|", `kibana.alert.uuid`)'
        );
        expect(harvestQuery).toContain('recent_keys = TOP(fp_recency_key');
        expect(harvestQuery).toContain('MV_EXPAND recent_keys');
        expect(harvestQuery).toContain('alert_id = SUBSTRING(recent_keys, 19)');
        expect(harvestQuery).toContain('alert_ids = VALUES(alert_id)');
      });

      // The gates live in the review children (one execution = one resume slot),
      // while the sweep fans out synchronously and joins once every gate settles.
      it('fans out one async review per rule without waiting on its gate', () => {
        const fanOut = tuningSteps.find(({ name }) => name === 'run_reviews')!;
        const launches = tuningSteps.filter(({ type }) => type === 'workflow.executeAsync');

        // A sync launch would park the sweep in WAITING_FOR_CHILD for up to 72h
        // per gate and block the space's scheduled sweeps behind it.
        expect(fanOut.type).toBe('foreach');
        expect(fanOut).not.toHaveProperty('timeout');
        expect(fanOut).not.toHaveProperty('branch-timeout');

        expect(launches.map(({ name }) => name)).toEqual(['run_review']);
        expect(launches[0].with?.['workflow-id']).toBe(ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID);
        // A start the engine rejects must not stop the remaining rules' reviews.
        expect(launches[0]['on-failure']).toEqual({ continue: true });
        expect(tuningSteps.map(({ type }) => type)).not.toContain('waitForApproval');
        expect(tuningSteps.map(({ type }) => type)).not.toContain('workflow.execute');

        const { concurrency } = (review as unknown as { settings: Record<string, unknown> })
          .settings as { concurrency: { key: string; strategy: string; max: number } };
        expect(concurrency.key).toContain('{{ inputs.rule_uuid }}');
        expect(concurrency.strategy).toBe('drop');
        expect(concurrency.max).toBe(1);
      });

      // The sweep finishes in seconds now that it does not join on gates, so two
      // sweeps in one space would only race each other for the same rules.
      it('runs one sweep per space at a time', () => {
        const { concurrency } = (tuning as unknown as { settings: Record<string, unknown> })
          .settings as { concurrency: { strategy: string; max: number } };

        expect(concurrency.strategy).toBe('drop');
        expect(concurrency.max).toBe(1);
      });

      // Decisions land in each review, not in the sweep: the sweep can only report
      // what it started and what was already in flight.
      it('reports launches and in-flight reviews instead of decisions', () => {
        const emit = tuningSteps.find(({ name }) => name === 'emit_result')!;
        const outputs = emit.with as Record<string, string>;
        const readFailure = tuningSteps.find(({ name }) => name === 'resolve_read_failure')!;
        const { failed: readFailed } = readFailure.with as Record<string, string>;

        expect(tuningSteps.map(({ name }) => name)).not.toContain('summarize_decisions');
        expect(Object.keys(outputs).sort()).toEqual([
          'harvest_failed',
          'lookup_failed',
          'reviews_in_flight',
          'reviews_requested',
          'rules_truncated',
        ]);
        expect(outputs.reviews_requested).toContain('steps.resolve_fanout_rows.output.rows');
        expect(outputs.reviews_in_flight).toContain('steps.collect_active_rules.output.expected');
        expect(outputs.harvest_failed).toBe('${{ steps.resolve_read_failure.output.failed }}');
        expect(readFailed).toContain('steps.list_enabled_rules.error != null');
        expect(readFailed).toContain('steps.screen_rule_fp_rates.error != null');
        expect(readFailed).toContain('steps.harvest_fp_alerts_by_rule.error != null');
        expect(outputs.lookup_failed).toContain('steps.list_active_reviews.error != null');
        expect(outputs.rules_truncated).toBe(
          '${{ steps.resolve_enabled_rules.output.truncated | default: false }}'
        );
      });
    });

    describe('coverage sweep', () => {
      const sweep = parse(
        getManagedWorkflowDefinition(ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID)!.yaml!
      ) as WorkflowYaml;
      const review = parse(
        getManagedWorkflowDefinition(ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID)!.yaml!
      ) as WorkflowYaml;
      const sweepSteps = flattenSteps(sweep.steps as unknown as NestedStep[]);
      const consts = sweep.consts as Record<string, unknown>;
      const step = (name: string) => sweepSteps.find((s) => s.name === name)!;
      const withOf = (name: string) => step(name).with as Record<string, unknown>;
      const sweepTypes = sweepSteps.map(({ type }) => type);

      // The review keys its concurrency group on the indicator id and the sweep parses
      // those keys back into ids. If the prefix drifts on either side the sweep excludes
      // nothing and re-dispatches every open indicator.
      it('parses the review concurrency key prefix the review actually uses', () => {
        const { concurrency } = (review as unknown as { settings: Record<string, unknown> })
          .settings as { concurrency: { key: string; strategy: string; max: number } };
        const collect = String(withOf('collect_active_indicators').parsed);

        expect(concurrency.key).toBe('coverage-{{ inputs.ki_id }}');
        expect(concurrency.strategy).toBe('drop');
        expect(concurrency.max).toBe(1);
        expect(collect).toContain("map: 'concurrencyGroupKey'");
        expect(collect).toContain("remove: 'coverage-'");
      });

      // `remove` strips every occurrence, not a prefix, and `join`/`split` use a comma.
      // A comma inside a key would yield more ids than there are reviews, and a fragment
      // could name an unrelated indicator. The ids are published only when the parse
      // yields exactly one id per active review, the same integrity check the rule-tuning
      // sweep applies.
      it('publishes the parsed ids only when they match the number of active reviews', () => {
        const collect = withOf('collect_active_indicators');
        const resolve = step('resolve_active_indicators');

        expect(String(collect.parsed_count)).toContain("remove: 'coverage-'");
        expect(String(collect.parsed_count)).toContain('| size');
        expect(String(resolve.if)).toContain(
          'steps.collect_active_indicators.output.parsed_count == steps.collect_active_indicators.output.count'
        );
        expect(String((resolve.with as Record<string, unknown>).indicator_ids)).toContain(
          'steps.collect_active_indicators.output.parsed'
        );
      });

      // Active reviews are read from the engine, never from the indicator. If the lookup
      // fails, the sweep continues with an empty list. Then every pending indicator is a
      // candidate, and the review's own concurrency key drops a duplicate review.
      it('lists active reviews of the review workflow and continues when the lookup fails', () => {
        const lookup = step('list_active_reviews');
        const path = String(lookup.with?.path);

        expect(lookup.type).toBe('kibana.request');
        expect(path).toContain('/s/{{ workflow.spaceId }}/api/workflows/workflow/');
        expect(path).toContain(
          `/api/workflows/workflow/${ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID}/executions?`
        );
        for (const status of [
          'pending',
          'queued',
          'waiting',
          'waiting_for_input',
          'waiting_for_child',
          'running',
        ]) {
          expect(path).toContain(`statuses=${status}`);
        }
        // The executions API rejects size > 100. size=100 is the maximum allowed.
        expect(path).toContain('size=100');
        expect(lookup['on-failure']).toEqual({ continue: true });
      });

      // Limit of active reviews per space: free = maximum minus active, never below zero.
      // The manual input can only lower the maximum.
      it('tops the space up to max_open_checks and no further', () => {
        const free = String(withOf('resolve_free_slots').free);
        const inputs = (
          sweep.triggers as unknown as Array<{
            type: string;
            inputs?: { properties: Record<string, { maximum?: number }> };
          }>
        ).find(({ type }) => type === 'manual')!.inputs!.properties;

        expect(consts.max_open_checks).toBe(100);
        expect(free).toContain('inputs.max_open_checks | default: consts.max_open_checks');
        expect(free).toContain('minus: steps.collect_active_indicators.output.count');
        expect(free).toContain('at_least: 0');
        // dispatch is capped by both the ceiling and the per-sweep batch size
        const dispatch = String(withOf('resolve_dispatch_batch').indicators);
        expect(dispatch).toContain('slice: 0, steps.resolve_free_slots.output.free');
        expect(dispatch).toContain('slice: 0, steps.resolve_batch_size.output.size');
        expect(inputs.max_open_checks.maximum).toBe(consts.max_open_checks);
      });

      it('resolves batch_size from input or default and caps dispatch to it', () => {
        const batchSize = String(withOf('resolve_batch_size').size);
        const inputs = (
          sweep.triggers as unknown as Array<{
            type: string;
            inputs?: { properties: Record<string, { maximum?: number }> };
          }>
        ).find(({ type }) => type === 'manual')!.inputs!.properties;

        expect(consts.batch_size).toBe(5);
        expect(batchSize).toContain('inputs.batch_size | default: consts.batch_size');
        expect(inputs.batch_size.maximum).toBe(50);
      });

      // Indicators with an active review are excluded in the query itself, so they never
      // take a result slot from a free one. The search size is the maximum allowed batch_size
      // input (50) so all valid batch sizes have enough candidates to slice from.
      it('searches pending indicators minus the active ones, sized for the max batch', () => {
        const search = step('search_pending_indicators');
        const query = JSON.stringify(search.with?.query);

        expect(search.type).toBe('elasticsearch.search');
        expect(String(search.with?.index)).toContain('ai-index-idx-');
        expect(query).toContain('"type":"security.coverage"');
        expect(query).toContain('"attributes.status":"pending"');
        expect(query).toContain('must_not');
        expect(query).toContain(
          '"ids":{"values":"${{ steps.resolve_active_indicators.output.indicator_ids | default: consts.no_rows }}"}'
        );
        expect(search.with?.size).toBe(50);
        expect(search['on-failure']).toEqual({ continue: true });
      });

      // The first gap write creates the index, so a project with no hunt report yet has
      // none. A missing index is an empty queue. Any other read failure fails the run.
      // `ignore_unavailable` would also hide a closed index, so the search does not set it.
      it('does not hide an unavailable index from the search', () => {
        const search = withOf('search_pending_indicators');

        expect(search).not.toHaveProperty('ignore_unavailable');
        expect(search).not.toHaveProperty('allow_no_indices');
      });

      // Failed shards or a timeout would otherwise read as fewer gaps.
      it('rejects partial search results', () => {
        expect(withOf('search_pending_indicators').allow_partial_search_results).toBe(false);
      });

      // Only a missing index is not unreadable. The Elasticsearch client puts the error type
      // on the first line of the message, then its causes.
      it.each([
        [false, undefined],
        [
          false,
          'index_not_found_exception\n\tRoot causes:\n\t\tindex_not_found_exception: no such index [x]',
        ],
        [true, 'index_closed_exception\n\tRoot causes:\n\t\tindex_closed_exception: closed'],
        [
          true,
          'security_exception\n\tRoot causes:\n\t\tsecurity_exception: unauthorized on indices [ai-index-idx-index_not_found_exception]',
        ],
        [true, 'search_phase_execution_exception'],
      ])('sets unreadable to %s when the search error is %j', (unreadable, message) => {
        const search = message ? { error: { message } } : { output: { hits: { hits: [] } } };
        const type = resolveExpression(withOf('resolve_search_error_type').type, {
          steps: { search_pending_indicators: search },
        });
        const flag = withOf('resolve_search_unreadable').unreadable;

        expect(
          resolveExpression(flag, {
            steps: {
              search_pending_indicators: search,
              resolve_search_error_type: { output: { type } },
            },
          })
        ).toBe(unreadable);
      });

      it('resolves the error type, then the unreadable flag, right after the search', () => {
        const names = sweepSteps.map(({ name }) => name);
        const search = names.indexOf('search_pending_indicators');

        expect(names.slice(search + 1, search + 3)).toEqual([
          'resolve_search_error_type',
          'resolve_search_unreadable',
        ]);
      });

      // The dependency checks run before anything else, so a failed check starts no review,
      // opens no investigation and calls no model.
      it('checks its dependencies, reports a blocked run, then fails, before any other step', () => {
        const names = sweepSteps.map(({ name }) => name);

        expect(names.slice(0, 6)).toEqual([
          'check_context_engine',
          'check_alertzero',
          'report_worker_blocked',
          'fail_context_engine_unavailable',
          'fail_alertzero_unavailable',
          'list_pending_coverage_proposals',
        ]);
      });

      describe('expiring stale coverage proposals', () => {
        const enable = {
          id: 'proposal-1',
          actionWorkflowId: 'system-alertzero-action-enable-rule',
          actionInput: { id: 'rule-1', expected_revision: 0 },
        };
        const install = {
          id: 'proposal-2',
          actionWorkflowId: 'system-alertzero-action-install-prebuilt-rule',
          actionInput: { rule_id: 'prebuilt-1', version: 3 },
        };
        const edit = { id: 'proposal-3', actionWorkflowId: 'system-alertzero-action-edit-rule' };
        const confirm = { id: 'proposal-4' };
        const expireSteps = sweepSteps.filter(({ type }) => type === 'proposals.updateProposal');
        const noteSteps = sweepSteps.filter(
          ({ type }) => type === 'ai.conversation.add_user_message'
        );
        const reasonOf = async (name: string, context: Record<string, unknown>) =>
          (
            await createWorkflowLiquidEngine().parseAndRender(String(withOf(name).reason), context)
          ).trim();
        const deleted =
          "The rule was deleted after this proposal was created, so it can't be enabled.";
        const changed =
          'The rule "Rule A" was changed by "jane" after this proposal was created, so it can\'t be enabled.';
        const notFound = { error: { message: 'HTTP 404: Not Found' } };
        const serverError = { error: { message: 'HTTP 500: Internal Server Error' } };

        it('expires before it looks for gaps, so a stale proposal is gone the same sweep', () => {
          const names = sweepSteps.map(({ name }) => name);

          expect(names.indexOf('expire_stale_install_proposals')).toBeLessThan(
            names.indexOf('list_active_reviews')
          );
        });

        it('checks each loop only for its own action, and nothing else in the queue', () => {
          const context = {
            consts,
            steps: {
              list_pending_coverage_proposals: {
                output: { proposals: [enable, install, edit, confirm] },
              },
            },
          };
          const loop = (name: string) =>
            resolveExpression((step(name) as NestedStep & { foreach?: string }).foreach, context);

          expect(loop('expire_stale_enable_proposals')).toEqual([enable]);
          expect(loop('expire_stale_install_proposals')).toEqual([install]);
        });

        it('expires nothing when the proposals cannot be listed', () => {
          const context = { consts, steps: { list_pending_coverage_proposals: serverError } };

          for (const name of ['expire_stale_enable_proposals', 'expire_stale_install_proposals']) {
            expect(
              resolveExpression((step(name) as NestedStep & { foreach?: string }).foreach, context)
            ).toEqual([]);
          }
        });

        // Every pending enable or install proposal belongs to an active review, so one
        // page as large as the active-review cap holds them all.
        it('lists only enable and install proposals, all on one page', async () => {
          const query = withOf('list_pending_coverage_proposals').query as Record<string, unknown>;
          const actions = await createWorkflowLiquidEngine().parseAndRender(
            String(query.actionWorkflowIds),
            { consts }
          );

          expect(actions).toBe(
            'system-alertzero-action-enable-rule,system-alertzero-action-install-prebuilt-rule'
          );
          expect(query).toEqual(expect.objectContaining({ status: 'pending', origin: 'alertzero' }));
          expect(query.from).toBeUndefined();
          expect(query.size).toBeGreaterThanOrEqual(consts.max_open_checks as number);
        });

        it('never stops the sweep', () => {
          const names = [
            'list_pending_coverage_proposals',
            'find_enable_rules',
            'find_installed_rules',
            'review_prebuilt_rules',
            'fetch_missing_rule',
            ...expireSteps.map(({ name }) => name),
            ...noteSteps.map(({ name }) => name),
          ];

          expect(expireSteps.map(({ name }) => name)).toEqual([
            'expire_enable_proposal',
            'expire_install_proposal',
          ]);
          expect(noteSteps.map(({ name }) => name)).toEqual([
            'note_enable_expiry',
            'note_install_expiry',
          ]);
          for (const name of names) {
            expect(step(name)['on-failure']).toEqual({ continue: true });
          }
        });

        describe('batched lookups', () => {
          const second = {
            ...enable,
            id: 'proposal-5',
            actionInput: { id: 'rule-2"', expected_revision: 0 },
          };
          const render = async (proposals: unknown[]) => {
            const lookups = withOf('resolve_coverage_lookups') as Record<string, string>;
            const context = {
              consts,
              steps: { list_pending_coverage_proposals: { output: { proposals } } },
            };
            const engine = createWorkflowLiquidEngine();
            const [enableFilter, installFilter, packageFilter] = await Promise.all(
              ['enable_filter', 'install_filter', 'package_filter'].map((key) =>
                engine.parseAndRender(lookups[key], context)
              )
            );
            return { enableFilter, installFilter, packageFilter };
          };

          // A quote would end the KQL string early, so it is dropped from the id.
          it('joins every target into one filter per lookup', async () => {
            expect(await render([enable, second, install, edit])).toEqual({
              enableFilter: 'alert.id: "alert:rule-1" or alert.id: "alert:rule-2"',
              installFilter: 'alert.attributes.params.ruleId: "prebuilt-1"',
              packageFilter: 'security-rule.rule_id: "prebuilt-1"',
            });
          });

          it('skips each lookup that has no targets', async () => {
            const filters = await render([edit, confirm]);
            const output = {
              enable_filter: filters.enableFilter,
              install_filter: filters.installFilter,
              package_filter: filters.packageFilter,
            };

            for (const name of ['find_enable_rules', 'find_installed_rules', 'review_prebuilt_rules']) {
              expect(
                resolveExpression(step(name).if, {
                  steps: { resolve_coverage_lookups: { output } },
                })
              ).toBe(false);
            }
          });

          it('fetches at most one page of as many rules as it lists proposals', () => {
            const size = (withOf('list_pending_coverage_proposals').query as { size: number }).size;

            for (const name of ['find_enable_rules', 'find_installed_rules']) {
              expect(String(withOf(name).path)).toContain(`per_page=${size}&`);
            }
            expect((withOf('review_prebuilt_rules').body as { per_page: number }).per_page).toBe(size);
          });
        });

        const enableContext = (found: unknown, missing?: unknown) => {
          const rule = resolveExpression(withOf('match_enable_rule').rule, {
            consts,
            foreach: { item: enable },
            steps: { find_enable_rules: found },
          });
          return {
            foreach: { item: enable },
            steps: {
              find_enable_rules: found,
              match_enable_rule: { output: { rule } },
              fetch_missing_rule: missing,
            },
          };
        };
        const foundRules = (...rules: Array<Record<string, unknown>>) => ({
          output: { data: rules },
        });

        const ruleA = { id: 'rule-1', name: 'Rule A', updated_by: 'jane', enabled: false };

        it.each([
          ['a deleted rule', foundRules(), notFound, deleted],
          ['a missing rule that reads fine on its own', foundRules(), { output: {} }, ''],
          ['a missing rule whose read failed', foundRules(), serverError, ''],
          ['a failed batch read', serverError, undefined, ''],
          [
            'an edited rule',
            foundRules({ id: 'other' }, { ...ruleA, revision: 1 }),
            undefined,
            changed,
          ],
          ['an unchanged rule', foundRules({ ...ruleA, revision: 0 }), undefined, ''],
          // Enabling bumps the revision. The action succeeds with a note on approval.
          [
            'a rule enabled by hand',
            foundRules({ ...ruleA, revision: 1, enabled: true }),
            undefined,
            '',
          ],
        ])('handles an enable proposal for %s', async (_, found, missing, expected) => {
          expect(await reasonOf('resolve_enable_staleness', enableContext(found, missing))).toBe(
            expected
          );
        });

        it.each([
          ['missing from the batch', foundRules(), true],
          ['in the batch', foundRules({ id: 'rule-1', revision: 0 }), false],
          ['after a failed batch read', serverError, false],
        ])('reads a rule on its own only when it is %s', (_, found, expected) => {
          expect(resolveExpression(step('fetch_missing_rule').if, enableContext(found))).toBe(
            expected
          );
        });

        it('leaves an enable proposal without a revision alone', async () => {
          const context = enableContext(foundRules({ ...ruleA, revision: 3 }));

          expect(
            await reasonOf('resolve_enable_staleness', {
              ...context,
              foreach: { item: { ...enable, actionInput: { id: 'rule-1' } } },
            })
          ).toBe('');
        });

        const installContext = (installed: unknown, packaged: unknown) => {
          const match = withOf('match_install_rule') as Record<string, string>;
          const steps = { find_installed_rules: installed, review_prebuilt_rules: packaged };
          const resolve = (key: string) =>
            resolveExpression(match[key], { consts, foreach: { item: install }, steps });
          return {
            foreach: { item: install },
            steps: {
              ...steps,
              match_install_rule: {
                output: { installed: resolve('installed'), packaged: resolve('packaged') },
              },
            },
          };
        };
        const reviewed = (...rules: Array<Record<string, unknown>>) => ({ output: { rules } });

        it.each([
          [
            'a rule installed since',
            foundRules({ rule_id: 'prebuilt-1', name: 'Rule B' }),
            reviewed(),
            'The rule "Rule B" was installed after this proposal was created.',
          ],
          ['a failed rule lookup', serverError, reviewed(), ''],
          [
            'a rule still at its version',
            foundRules(),
            reviewed({ rule_id: 'prebuilt-1', version: 3 }),
            '',
          ],
          [
            'a newer package version',
            foundRules(),
            reviewed(
              { rule_id: 'x', version: 9 },
              { rule_id: 'prebuilt-1', name: 'Rule B', version: 4 }
            ),
            'The rule "Rule B" is now at version 4, but this proposal was for version 3.',
          ],
          // Machine learning rules are hidden without machine learning privileges.
          ['a rule missing from the review', foundRules(), reviewed(), ''],
          ['a failed review', foundRules(), serverError, ''],
        ])('handles an install proposal for %s', async (_, installed, packaged, expected) => {
          expect(
            await reasonOf('resolve_install_staleness', installContext(installed, packaged))
          ).toBe(expected);
        });

        describe.each([
          ['enable', 'resolve_enable_staleness', 'expire_enable_proposal', 'note_enable_expiry'],
          ['install', 'resolve_install_staleness', 'expire_install_proposal', 'note_install_expiry'],
        ])('an expired %s proposal', (_, resolve, expire, note) => {
          const context = (reason: string, expireResult: unknown, conversationId?: string) => ({
            foreach: { item: { id: 'proposal-1', conversationId } },
            steps: { [resolve]: { output: { reason } }, [expire]: expireResult },
          });

          it('is expired with the reason, and only when there is one', async () => {
            expect(withOf(expire).status).toBe('expired');
            expect(
              await createWorkflowLiquidEngine().parseAndRender(
                String(withOf(expire).rationale),
                context(deleted, undefined)
              )
            ).toBe(deleted);
            expect(resolveExpression(step(expire).if, context(deleted, undefined))).toBe(true);
            expect(resolveExpression(step(expire).if, context('', undefined))).toBe(false);
          });

          it.each([
            ['the proposal expired', deleted, { output: {} }, 'conversation-1', true],
            ['nothing is stale', '', undefined, 'conversation-1', false],
            ['the expiry failed', deleted, serverError, 'conversation-1', false],
            ['the proposal has no conversation', deleted, { output: {} }, undefined, false],
          ])(
            'tells the investigation only when %s',
            (__, reason, expireResult, conversationId, expected) => {
              expect(
                resolveExpression(step(note).if, context(reason, expireResult, conversationId))
              ).toBe(expected);
            }
          );

          it('says why and what happens next', async () => {
            const message = await createWorkflowLiquidEngine().parseAndRender(
              String(withOf(note).message),
              context(deleted, { output: {} }, 'conversation-1')
            );

            expect(withOf(note).conversation_id).toBe('{{ foreach.item.conversationId }}');
            expect(withOf(note).author_name).toBe('{{ consts.author_name }}');
            expect(consts.author_name).toBe('Rule Coverage worker');
            expect(message).toBe(
              `**Proposal expired.** ${deleted}\n\nThe gap stays pending, so a later review checks it again.`
            );
          });
        });
      });

      // Reviews record decisions through Context Engine. With it off, a decided gap stays
      // pending and every sweep reviews it again.
      it('fails when Context Engine is unavailable', () => {
        const check = step('check_context_engine');
        const failure = step('fail_context_engine_unavailable');

        expect(check.type).toBe('kibana.request');
        expect(check.with?.method).toBe('GET');
        // Built from Context Engine's own route constants, so a moved route fails this test.
        expect(check.with?.path).toBe(
          `/s/{{ workflow.spaceId }}${AI_INDEX_BY_ID_PATH.replace(
            '{aiIndexId}',
            '{{ inputs.ai_index_id | default: consts.ai_index_id }}'
          )}`
        );
        expect(check.with?.headers).toEqual({ 'elastic-api-version': AI_INDEX_API_VERSION });
        expect(check['on-failure']).toEqual({ continue: true });
        expect(failure.type).toBe('workflow.fail');
        expect(failure.if).toBe('${{ steps.check_context_engine.error != null }}');
        expect(String(failure.with?.message)).toContain('contextEngine:enabled');
      });

      // Reviews open investigations and proposals. The AlertZero route answers 404, 403 or
      // 503 from the same checks the AlertZero UI and API use (`withAlertZeroEnabled`).
      it('fails when AlertZero or its dependencies are unavailable', () => {
        const check = step('check_alertzero');
        const failure = step('fail_alertzero_unavailable');

        expect(check.type).toBe('kibana.request');
        expect(check.with?.method).toBe('GET');
        // Built from AlertZero's own route constants, so a moved route fails this test.
        expect(check.with?.path).toBe(
          `/s/{{ workflow.spaceId }}${ALERTZERO_WATCH_URL_TEMPLATE.replace(
            '{watchId}',
            SYSTEM_SECURITY_WATCH_DETECTION_ID
          )}`
        );
        expect(check.with?.headers).toEqual({ 'elastic-api-version': API_VERSIONS.internal.v1 });
        expect(check['on-failure']).toEqual({ continue: true });
        expect(failure.type).toBe('workflow.fail');
        expect(failure.if).toBe('${{ steps.check_alertzero.error != null }}');
        expect(String(failure.with?.message)).toContain('steps.check_alertzero.error.message');
      });

      it('reports a blocked run only when a dependency check fails', () => {
        const report = step('report_worker_blocked');

        expect(report.if).toBe(
          '${{ steps.check_context_engine.error != null or steps.check_alertzero.error != null }}'
        );
        expect(report.with).toEqual({
          event: 'worker_run_completed',
          run_outcome: 'blocked_precondition',
          degraded_reason: 'dependency_unavailable',
        });
      });

      // The search continues on failure so the outcome is still reported, then the run
      // ends as failed unless the index is missing. A completed run with zero pending then
      // always means an empty queue.
      it('fails the run after reporting the outcome when the gaps are unreadable', () => {
        const names = sweepSteps.map(({ name }) => name);
        const failure = step('emit_search_failure');
        const outputs = (sweep.outputs as Array<{ name: string }>).map(({ name }) => name);

        expect(failure.type).toBe('workflow.output');
        expect(failure.status).toBe('failed');
        expect(failure.if).toBe('${{ steps.resolve_search_unreadable.output.unreadable == true }}');
        expect(names.indexOf('report_worker_run_completed')).toBeLessThan(
          names.indexOf('emit_search_failure')
        );
        expect(names.indexOf('emit_search_failure')).toBeLessThan(names.indexOf('emit_result'));
        expect(Object.keys(failure.with ?? {})).toEqual(['message', ...outputs]);
        expect(failure.with?.search_failed).toBe(true);
        expect(String(failure.with?.message)).toContain(
          'steps.search_pending_indicators.error.message'
        );
      });

      // All spaces share one indicator index. The sweep and the review filter on the same field.
      it('scopes the sweep search and the review read to the current space', () => {
        const spaceFilter = { term: { 'attributes.space_id': '{{ workflow.spaceId }}' } };
        const sweepQuery = withOf('search_pending_indicators').query as {
          bool: { filter: unknown[] };
        };
        const reviewRead = flattenSteps(review.steps as unknown as NestedStep[]).find(
          ({ name }) => name === 'read_ki'
        );
        const reviewQuery = reviewRead?.with?.query as { bool?: { filter?: unknown[] } };

        expect(sweepQuery.bool.filter).toContainEqual(spaceFilter);
        expect(reviewQuery?.bool?.filter).toContainEqual(spaceFilter);
      });

      // Only `_id` reaches the review. An indicator's content can be 64 kB, so 50 hits
      // would move megabytes the sweep never reads.
      it('reads no indicator content', () => {
        expect(step('search_pending_indicators').with?._source).toBe(false);
        expect(
          ((step('start_reviews').steps ?? [])[0].with?.inputs as Record<string, string>).ki_id
        ).toBe('{{ foreach.item._id }}');
      });

      // The window counts from the indicator's creation time, which `context-engine`
      // stamps once. An indicator that leaves the window is never reviewed, so the sweep
      // takes the oldest ones in the window first.
      it('looks back a bounded number of days and takes the oldest indicators first', () => {
        const search = step('search_pending_indicators');
        const query = JSON.stringify(search.with?.query);
        const inputs = (
          sweep.triggers as unknown as Array<{
            type: string;
            inputs?: { properties: Record<string, { minimum?: number; maximum?: number }> };
          }>
        ).find(({ type }) => type === 'manual')!.inputs!.properties;

        expect(consts.lookback_days).toBe(14);
        expect(query).toContain(
          '"gte":"now-{{ inputs.lookback_days | default: consts.lookback_days }}d"'
        );
        expect(JSON.stringify(search.with?.sort)).toContain('"order":"asc"');
        expect(inputs.lookback_days.minimum).toBe(1);
        expect(inputs.lookback_days.maximum).toBe(90);
      });

      // A review parks on its proposal for up to its timeout, and an expired proposal
      // leaves the indicator pending for the next sweep. That sweep only retries it if
      // the indicator is still inside the window.
      it('looks back further than the longest review can park', () => {
        const { timeout } = (review as unknown as { settings: { timeout: string } }).settings;
        const reviewHours = Number(timeout.replace(/h$/, ''));

        expect(timeout).toMatch(/^\d+h$/);
        expect(Number(consts.lookback_days) * 24).toBeGreaterThan(reviewHours);
      });

      // Async fan-out: the sweep starts one review per indicator and exits. Each review
      // waits for its approval in its own execution. Nothing in the sweep waits.
      it('starts one async review per indicator and never waits for an approval', () => {
        const loop = step('start_reviews') as NestedStep & { foreach?: string };
        const launches = sweepSteps.filter(({ type }) => type === 'workflow.executeAsync');

        expect(loop.type).toBe('foreach');
        expect(String(loop.foreach)).toContain('steps.resolve_dispatch_batch.output.indicators');
        expect(launches.map(({ name }) => name)).toEqual(['start_review']);
        expect(launches[0].with?.['workflow-id']).toBe(ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID);
        expect((launches[0].with?.inputs as Record<string, string>).ki_id).toBe(
          '{{ foreach.item._id }}'
        );
        expect((launches[0].with?.inputs as Record<string, string>).autonomy_level).toBe(
          "{{ inputs.autonomy_level | default: 'manual' }}"
        );
        expect(sweepTypes).not.toContain('workflow.execute');
        expect(sweepTypes).not.toContain('waitForApproval');
        expect(sweepTypes).not.toContain('parallel');
      });

      // The sweep exits in seconds, so one at a time per space is enough. A schedule
      // cannot live on a workflow installed in the global space, so it is manual only.
      it('is manual-only with one sweep per space at a time', () => {
        const triggers = sweep.triggers as unknown as Array<{ type: string }>;
        const { concurrency } = (sweep as unknown as { settings: Record<string, unknown> })
          .settings as { concurrency: { strategy: string; max: number } };

        expect(triggers.map(({ type }) => type)).toEqual(['manual']);
        expect(concurrency.strategy).toBe('drop');
        expect(concurrency.max).toBe(1);
      });

      // The sweep reads the queue and never writes to it; the review owns the outcome.
      it('never writes to the knowledge indicators', () => {
        for (const type of [
          'context-engine.createKi',
          'context-engine.updateKi',
          'context-engine.deleteKi',
          'elasticsearch.index',
          'elasticsearch.update',
        ]) {
          expect(sweepTypes).not.toContain(type);
        }
      });

      // The coverage skill lives in the review; the sweep runs no agent.
      it('keeps the coverage skill inside the review', () => {
        const skills = (id: string) =>
          projectSkillsFromDefinition(parse(getManagedYaml(id)) as WorkflowYaml, undefined);

        expect(skills(ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID)).toEqual([]);
        expect(skills(ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'detection-coverage', kind: 'skill' }),
          ])
        );
      });

      // Each failed read is reported separately. A failed lookup does not fail the run.
      it('reports the queue and each failed read separately', () => {
        const emit = withOf('emit_result') as Record<string, string>;
        const outputs = (sweep.outputs as Array<{ name: string }>).map(({ name }) => name);

        expect(outputs).toEqual([
          'pending',
          'started',
          'in_flight',
          'search_failed',
          'lookup_failed',
        ]);
        expect(String(emit.pending)).toContain(
          'steps.search_pending_indicators.output.hits.total.value'
        );
        expect(String(emit.started)).toContain('steps.resolve_dispatch_batch.output.indicators');
        expect(String(emit.in_flight)).toContain('steps.collect_active_indicators.output.count');
        expect(String(emit.search_failed)).toContain(
          'steps.resolve_search_unreadable.output.unreadable'
        );
        expect(String(emit.lookup_failed)).toContain('steps.list_active_reviews.error != null');
      });
    });
  });
});
