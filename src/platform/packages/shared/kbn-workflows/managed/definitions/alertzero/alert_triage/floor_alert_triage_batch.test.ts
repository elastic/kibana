/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID } from './floor_alert_analysis';
import FLOOR_ALERT_ANALYSIS_YAML from './floor_alert_analysis.yaml';
import FLOOR_ALERT_TRIAGE_BATCH_YAML from './floor_alert_triage_batch.yaml';
import FLOOR_ALERT_TRIAGE_REVIEW_YAML from './floor_alert_triage_review.yaml';
import { createWorkflowLiquidEngine } from '../../../../common/utils';
import { buildFieldsZodValidator } from '../../../../spec/lib/build_fields_zod_validator';
import { getInputsFromDefinition } from '../../../../spec/lib/field_conversion';
import { ConcurrencySettingsSchema, WorkflowSchema } from '../../../../spec/schema';

interface YamlStep {
  name: string;
  type?: string;
  with?: Record<string, unknown>;
  steps?: YamlStep[];
  else?: YamlStep[];
  'on-failure'?: { fallback?: YamlStep[] };
}

interface ParsedWorkflow {
  settings?: { concurrency?: Record<string, unknown> };
  triggers: Array<{
    type: string;
    inputs?: { properties: Record<string, unknown>; required?: string[] };
  }>;
  steps: YamlStep[];
}

const flatten = (steps: YamlStep[]): YamlStep[] =>
  steps.flatMap((s) => [
    s,
    ...flatten(s.steps ?? []),
    ...flatten(s.else ?? []),
    ...flatten(s['on-failure']?.fallback ?? []),
  ]);

const batch = parse(FLOOR_ALERT_TRIAGE_BATCH_YAML) as ParsedWorkflow;
const review = parse(FLOOR_ALERT_TRIAGE_REVIEW_YAML) as ParsedWorkflow;
const analysis = parse(FLOOR_ALERT_ANALYSIS_YAML) as ParsedWorkflow;

const batchSteps = flatten(batch.steps);
const stepByName = (name: string) => {
  const step = batchSteps.find((s) => s.name === name);
  if (!step) throw new Error(`No step named ${name}`);
  return step;
};
const manualInputs = (workflow: ParsedWorkflow) =>
  workflow.triggers.find(({ type }) => type === 'manual')?.inputs;

describe('Alert Triage batch workflow', () => {
  describe('input contract (Worker → batch)', () => {
    it('takes exactly the rule, the alert ids, the autonomy and the confidence floor', () => {
      const inputs = manualInputs(batch);

      expect(Object.keys(inputs?.properties ?? {}).sort()).toEqual([
        'alert_ids',
        'autonomy',
        'confidence_floor',
        'rule_id',
        'rule_name',
      ]);
      expect([...(inputs?.required ?? [])].sort()).toEqual([
        'alert_ids',
        'autonomy',
        'confidence_floor',
        'rule_id',
        'rule_name',
      ]);
    });

    it('has no alert trigger and reads no rule execution event, so a sweep can start it', () => {
      expect(batch.triggers.map(({ type }) => type)).toEqual(['manual']);
      expect(FLOOR_ALERT_TRIAGE_BATCH_YAML).not.toMatch(/\bevent\./);
    });

    it('caps a batch at 100 alerts, the planner batch cap', () => {
      expect(manualInputs(batch)?.properties.alert_ids).toEqual(
        expect.objectContaining({ minItems: 1, maxItems: 100 })
      );
    });

    it('loads the alert documents by id before anything else reads them', () => {
      expect(stepByName('load_alerts')).toEqual(
        expect.objectContaining({
          type: 'alertzero.triage.loadAlerts',
          with: { alert_ids: '${{ inputs.alert_ids }}' },
        })
      );
      const names = batchSteps.map(({ name }) => name);
      expect(names.indexOf('load_alerts')).toBeLessThan(names.indexOf('classify_alerts'));
    });

    it('does not retry a size error, and marks the alerts failed only for it', () => {
      const { 'on-failure': onFailure } = stepByName('load_alerts') as YamlStep & {
        'on-failure': { retry: { condition: string } };
      };
      expect(onFailure.retry.condition).toBe("${{ error.type != 'StepSizeLimitExceeded' }}");
      expect(stepByName('release_claims_load_failed')).toEqual(
        expect.objectContaining({
          if: "${{ steps.load_alerts.error.type == 'StepSizeLimitExceeded' }}",
        })
      );
    });

    // `error` is empty inside fallback steps, so the error is read from steps.load_alerts instead.
    it('continues past a load error and fails the run in a guard that reads the step error', () => {
      const { 'on-failure': onFailure } = stepByName('load_alerts') as YamlStep & {
        'on-failure': { continue?: boolean; fallback?: unknown };
      };
      expect(onFailure).toEqual(expect.objectContaining({ continue: true }));
      expect(onFailure.fallback).toBeUndefined();

      const guard = stepByName('guard_load_succeeded');
      expect(guard).toEqual(
        expect.objectContaining({ condition: '${{ steps.load_alerts.error != blank }}' })
      );
      expect(guard.steps?.map(({ name }) => name)).toEqual([
        'release_claims_load_failed',
        'abort_load_failed',
      ]);
      expect(stepByName('abort_load_failed').type).toBe('workflow.fail');

      const names = batchSteps.map(({ name }) => name);
      expect(names.indexOf('guard_load_succeeded')).toBe(names.indexOf('load_alerts') + 1);
    });
  });

  describe('concurrency', () => {
    it('is a valid queue policy keyed per space with a bounded wait', () => {
      const concurrency = batch.settings?.concurrency;

      expect(ConcurrencySettingsSchema.safeParse(concurrency).success).toBe(true);
      expect(concurrency).toEqual(
        expect.objectContaining({ strategy: 'queue', max: 4, 'queue-size': 36, 'queue-ttl': '2h' })
      );
    });
  });

  describe('classification contract (batch → Alert Triage classification)', () => {
    it('sends valid inputs when recall was skipped or failed', () => {
      const inputs = stepByName('classify_alerts').with?.inputs as Record<string, unknown>;
      const validator = buildFieldsZodValidator(
        getInputsFromDefinition(WorkflowSchema.parse(analysis))
      );
      const engine = createWorkflowLiquidEngine();
      const alert = {
        _id: 'alert-1',
        _index: '.internal.alerts-security.alerts-default-000001',
        '@timestamp': '2026-09-23T10:00:00.000Z',
        kibana: { alert: { rule: { uuid: 'rule-1' } } },
      };
      for (const recall of [undefined, { error: { message: 'Recall failed' } }]) {
        const context = {
          steps: {
            load_alerts: { output: { alerts: [alert], esql_omitted: false } },
            recall_closure_refusals: recall,
          },
          inputs: { confidence_floor: 0.85 },
          consts: { author_name: 'Alert Triage worker' },
        };
        const rendered = Object.fromEntries(
          Object.entries(inputs).map(([name, value]) => {
            if (typeof value !== 'string') return [name, value];
            const expression = /^\$\{\{(.*)\}\}$/.exec(value)?.[1];
            return [
              name,
              expression
                ? engine.evalValueSync(expression.trim(), context)
                : engine.parseAndRenderSync(value, context),
            ];
          })
        );
        expect(rendered.priorClosureRefusals).toBeUndefined();
        expect(validator.safeParse(rendered).success).toBe(true);
      }
    });

    it('passes earlier closure refusals to classification without a session filter and continues on recall failure', () => {
      const recall = stepByName('recall_closure_refusals');
      expect(recall).toMatchObject({
        type: 'alertzero.recallProposalDecisions',
        if: '${{ steps.load_alerts.output.closure_refusal_recall_query != blank }}',
        'on-failure': { continue: true },
      });
      expect(recall.with).toEqual({
        subject: '${{ steps.load_alerts.output.closure_refusal_recall_query }}',
        decision: 'dismissed',
        actionWorkflowId: 'system-alertzero-action-close-alerts-fp',
      });
      const classify = stepByName('classify_alerts');
      expect(batchSteps.indexOf(recall)).toBeLessThan(batchSteps.indexOf(classify));
      expect(classify.with?.inputs).toHaveProperty(
        'priorClosureRefusals',
        '${{ steps.recall_closure_refusals.output.text }}'
      );
    });

    it('passes only inputs the classification workflow declares', () => {
      const declared = Object.keys(manualInputs(analysis)?.properties ?? {});
      const passed = Object.keys(
        (stepByName('classify_alerts').with?.inputs as Record<string, unknown>) ?? {}
      );

      expect(passed.filter((input) => !declared.includes(input))).toEqual([]);
    });

    it('hands it the loaded documents, with auto-close off, on the Efficient tier', () => {
      expect(stepByName('classify_alerts').with).toEqual(
        expect.objectContaining({
          'workflow-id': 'system-security-floor-alert-analysis',
          inputs: expect.objectContaining({
            alerts: '${{ steps.load_alerts.output.alerts }}',
            autoCloseEnabled: false,
            connectorIdByFeature: 'alertzero_efficient',
            autoCloseConfidenceScoreMinThreshold: '${{ inputs.confidence_floor }}',
          }),
        })
      );
    });

    it('tells it when the batch was loaded without its ES|QL columns, so it does not read their absence as missing evidence', () => {
      const passed = stepByName('classify_alerts').with?.inputs as Record<string, unknown>;
      expect(passed.esqlOmitted).toBe('${{ steps.load_alerts.output.esql_omitted }}');
      expect(manualInputs(analysis)?.properties).toHaveProperty('esqlOmitted');
    });

    // The copy has no calledByWorker input and rejects undeclared ones, so the run would fail.
    it('does not send the flag the copy no longer declares', () => {
      const passed = stepByName('classify_alerts').with?.inputs as Record<string, unknown>;
      expect(passed).not.toHaveProperty('calledByWorker');
      expect(manualInputs(analysis)?.properties).not.toHaveProperty('calledByWorker');
    });

    it('supplies every input the classification workflow requires', () => {
      const passed = Object.keys(stepByName('classify_alerts').with?.inputs as object);
      expect(manualInputs(analysis)?.required).toEqual(['alerts']);
      expect((manualInputs(analysis)?.required ?? []).filter((i) => !passed.includes(i))).toEqual(
        []
      );
    });

    it('calls the managed copy that AlertZero installs, not the standalone workflow', () => {
      expect(stepByName('classify_alerts').with?.['workflow-id']).toBe(
        ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID
      );
    });
  });

  describe('closure review contract (batch → review)', () => {
    it('passes every input the review requires and nothing it does not declare', () => {
      const reviewInputs = manualInputs(review);
      const passed = Object.keys(
        (stepByName('start_fp_review').with?.inputs as Record<string, unknown>) ?? {}
      );

      expect(passed.filter((input) => !(input in (reviewInputs?.properties ?? {})))).toEqual([]);
      expect((reviewInputs?.required ?? []).filter((input) => !passed.includes(input))).toEqual([]);
    });

    it('starts the review asynchronously and takes the rule and floor from its own inputs', () => {
      const step = stepByName('start_fp_review');

      expect(step.type).toBe('workflow.executeAsync');
      expect(step.with?.inputs).toEqual(
        expect.objectContaining({
          rule_id: '{{ inputs.rule_id }}',
          rule_name: '{{ inputs.rule_name }}',
          confidence_floor: '${{ inputs.confidence_floor }}',
          autonomy: '{{ inputs.autonomy }}',
        })
      );
    });
  });

  describe('claim release', () => {
    const tagsOf = (name: string) =>
      (stepByName(name).with?.tags as { tags_to_add?: string[]; tags_to_remove?: string[] }) ?? {};
    const RELEASE = ['az:triage_pending', 'az:triage_exec:{{ execution.id }}'];

    it.each([
      'set_az_true_positive_tags_call',
      'set_az_false_positive_tags_call',
      'set_az_inconclusive_tags_call',
    ])('%s removes the claim in the same update that writes the verdict tag', (name) => {
      expect(tagsOf(name).tags_to_remove).toEqual(expect.arrayContaining(RELEASE));
    });

    it.each([
      'release_claims_no_alerts',
      'release_claims_load_failed',
      'release_claims_classify_failed',
      'release_unverdicted_claims_call',
    ])('%s marks the alerts failed and removes the claim, so no sweep retries them', (name) => {
      expect(tagsOf(name).tags_to_add).toEqual(['az:triage_failed']);
      expect(tagsOf(name).tags_to_remove).toEqual(RELEASE);
    });

    // A `{% if %}` around `${{ }}` renders to text ("$"), and the foreach over it then fails with
    // "must evaluate to an array", leaving the batch's claims held with no tag to say why.
    it('keeps every typed `${{ }}` value in a data.set free of Liquid tags', () => {
      const mixed = batchSteps
        .filter(({ type }) => type === 'data.set')
        .flatMap(({ name, with: values = {} }) =>
          Object.entries(values)
            .filter(([, value]) => typeof value === 'string')
            .filter(([, value]) => (value as string).includes('${{') && /{%/.test(value as string))
            .map(([key]) => `${name}.${key}`)
        );

      expect(mixed).toEqual([]);
    });

    it('sets the unverdicted ids to an array expression whether or not any verdict came back', () => {
      const setters = batchSteps.filter(
        ({ with: values }) => values && 'unverdicted_ids' in values
      );

      expect(setters.map(({ with: values }) => values?.unverdicted_ids)).toEqual([
        '${{ inputs.alert_ids }}',
        '${{ steps.classify_alerts.output.missing_alert_ids }}',
      ]);
    });

    it('bounds the analysis hop to one retry before it marks the alerts failed', () => {
      const onFailure = (
        stepByName('classify_alerts') as unknown as {
          'on-failure': { retry: { 'max-attempts': number } };
        }
      )['on-failure'];

      expect(onFailure.retry['max-attempts']).toBe(2);
    });
  });
});
