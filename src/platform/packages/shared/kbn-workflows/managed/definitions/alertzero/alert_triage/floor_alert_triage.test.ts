/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import FLOOR_ALERT_TRIAGE_YAML from './floor_alert_triage.yaml';
import FLOOR_ALERT_TRIAGE_BATCH_YAML from './floor_alert_triage_batch.yaml';
import { renderAlertTriageWorkerYaml } from './worker_template_values';
import { createWorkflowLiquidEngine } from '../../../../common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine';
import { ConcurrencySettingsSchema } from '../../../../spec/schema';
import { ALERT_TRIAGE_WORKER_SETTINGS_DEFAULTS } from '../worker_settings_defaults';

interface YamlStep {
  name: string;
  type?: string;
  if?: string;
  foreach?: string;
  with?: Record<string, unknown>;
  steps?: YamlStep[];
  'on-failure'?: {
    continue?: boolean;
    retry?: { 'max-attempts'?: number };
    fallback?: YamlStep[];
  };
}

interface ParsedSweep {
  settings: { concurrency: Record<string, unknown> };
  triggers: Array<{ type: string; with?: { every: string } }>;
  outputs: Array<{ name: string }>;
  consts: { batch_workflow_id: string };
  steps: YamlStep[];
}

const rendered = parse(
  renderAlertTriageWorkerYaml(FLOOR_ALERT_TRIAGE_YAML, {
    settingsVersion: 1,
    autonomyLevel: 'supervised',
    scheduleInterval: '15m',
    extras: {
      ...ALERT_TRIAGE_WORKER_SETTINGS_DEFAULTS.extras.defaultValue,
    },
  })
) as ParsedSweep;

const batch = parse(FLOOR_ALERT_TRIAGE_BATCH_YAML) as {
  triggers: Array<{ type: string; inputs?: { properties: object; required: string[] } }>;
};

const flatten = (steps: YamlStep[]): YamlStep[] =>
  steps.flatMap((step) => [step, ...flatten(step.steps ?? [])]);
const allSteps = flatten(rendered.steps);
const stepByName = (name: string): YamlStep => {
  const step = allSteps.find((candidate) => candidate.name === name);
  if (!step) throw new Error(`No step named ${name}`);
  return step;
};

describe('floor_alert_triage — the scheduled sweep', () => {
  describe('triggers and concurrency', () => {
    it('runs on the configured schedule and by hand, and no longer on a rule execution', () => {
      expect(rendered.triggers.map(({ type }) => type)).toEqual(['scheduled', 'manual']);
      expect(rendered.triggers[0].with?.every).toBe('15m');
    });

    it('drops an overlapping sweep, so there is one planner and one writer of claims per space', () => {
      expect(ConcurrencySettingsSchema.safeParse(rendered.settings.concurrency).success).toBe(true);
      expect(rendered.settings.concurrency).toEqual(
        expect.objectContaining({ strategy: 'drop', max: 1 })
      );
    });

    it('reads no rule execution event, which a scheduled run does not have', () => {
      expect(FLOOR_ALERT_TRIAGE_YAML).not.toMatch(/\bevent\./);
    });
  });

  describe('order', () => {
    it('reads the analysis tag prefix, then checks headroom, then matches decisions, then plans, then starts batches, then reports', () => {
      expect(rendered.steps.map(({ name }) => name)).toEqual([
        'read_analysis_tag_prefix',
        'read_headroom',
        'match_fp_decisions',
        'plan_sweep',
        'start_batches',
        'emit_result',
      ]);
    });
  });

  describe('planning inputs', () => {
    it('takes the budget, look-back and interval from the Worker settings', () => {
      expect(stepByName('plan_sweep').with).toEqual(
        expect.objectContaining({
          budget_per_hour: '${{ consts.worker_settings.extras.budgetPerHour }}',
          lookback_hours: '${{ consts.worker_settings.extras.lookbackHours }}',
          min_severity: '${{ consts.worker_settings.extras.minSeverity }}',
          exclude_building_blocks: '${{ consts.worker_settings.extras.excludeBuildingBlocks }}',
          excluded_rule_tags: '${{ consts.worker_settings.extras.excludedRuleTags }}',
          interval_minutes: '${{ consts.schedule_interval_minutes }}',
          headroom: '${{ steps.read_headroom.output }}',
        })
      );
    });
  });

  describe('decision matching', () => {
    it('never fails the sweep: a failed match leaves every alert for analysis', () => {
      expect(stepByName('match_fp_decisions')['on-failure']).toEqual({ continue: true });
    });

    it('reads the same scope settings as the planner, so it matches only what triage would look at', () => {
      const { with: matchInputs } = stepByName('match_fp_decisions');
      const { with: planInputs } = stepByName('plan_sweep');
      for (const key of [
        'lookback_hours',
        'min_severity',
        'exclude_building_blocks',
        'excluded_rule_tags',
        'analysis_tag_prefix',
      ]) {
        expect(matchInputs?.[key]).toBe(planInputs?.[key]);
      }
    });

    it('skips when Task Manager is not keeping up, so it adds no reads to a struggling cluster', () => {
      expect(stepByName('match_fp_decisions').if).toBe(
        "${{ steps.read_headroom.output.status == 'ok' }}"
      );
    });

    it('runs before the planner, so a matched alert is never planned first', () => {
      const names = rendered.steps.map(({ name }) => name);
      expect(names.indexOf('match_fp_decisions')).toBeLessThan(names.indexOf('plan_sweep'));
    });
  });

  describe('Worker → batch contract', () => {
    const batchInputs = batch.triggers.find(({ type }) => type === 'manual')?.inputs;

    it('starts the batch workflow it counts live batches of', () => {
      expect(stepByName('start_batch').with?.['workflow-id']).toBe(
        rendered.consts.batch_workflow_id
      );
      expect(stepByName('read_headroom').with?.batch_workflow_id).toContain(
        'consts.batch_workflow_id'
      );
    });

    it('passes exactly the inputs the batch declares and requires', () => {
      const passed = Object.keys(
        (stepByName('start_batch').with?.inputs as Record<string, unknown>) ?? {}
      ).sort();

      expect(passed).toEqual(Object.keys(batchInputs?.properties ?? {}).sort());
      expect(passed).toEqual([...(batchInputs?.required ?? [])].sort());
    });

    it('starts the batch asynchronously, so the sweep never waits for analysis', () => {
      expect(stepByName('start_batch').type).toBe('workflow.executeAsync');
    });

    it('passes the rule, the alert ids and the Worker settings the batch cannot read itself', () => {
      expect(stepByName('start_batch').with?.inputs).toEqual({
        rule_id: '{{ foreach.item.rule_id }}',
        rule_name: '{{ foreach.item.rule_name }}',
        alert_ids: '${{ foreach.item.alert_ids }}',
        autonomy: '{{ consts.worker_settings.autonomy }}',
        confidence_floor:
          '${{ consts.worker_settings.extras.autoCloseConfidenceScoreMinThreshold }}',
      });
    });
  });

  describe('linking a batch to its rule', () => {
    it('records the batch execution id on that batch’s alerts as az:triage_exec:<id>', () => {
      expect(stepByName('record_batch_execution').with).toEqual(
        expect.objectContaining({
          ids: '${{ foreach.item.alert_ids }}',
          tags: {
            tags_to_add: ['az:triage_exec:{{ steps.start_batch.output.executionId }}'],
            tags_to_remove: [],
          },
        })
      );
    });

    it('records it only when the batch started, and retries the write without failing the sweep', () => {
      const step = stepByName('record_batch_execution');

      expect(step.if).toBe('${{ steps.start_batch.error == blank }}');
      expect(step['on-failure']).toEqual(
        expect.objectContaining({ retry: { 'max-attempts': 3, delay: '5s' }, continue: true })
      );
    });

    // A claim with no execution tag looks dead to the next sweep, which would start the same
    // alerts again while this batch is still running.
    it('cancels the batch it just started when the execution tag cannot be stored', () => {
      const fallback = stepByName('record_batch_execution')['on-failure']?.fallback ?? [];
      const cancel = fallback.find(({ name }) => name === 'cancel_unlinked_batch');

      expect(fallback).toHaveLength(1);
      expect(cancel?.type).toBe('kibana.request');
      expect(cancel?.with).toEqual(
        expect.objectContaining({
          method: 'POST',
          path: '/s/{{ workflow.spaceId }}/api/workflows/executions/{{ steps.start_batch.output.executionId }}/cancel',
        })
      );
    });

    it('does not let a failed cancel stop the sweep from starting the other batches', () => {
      const fallback = stepByName('record_batch_execution')['on-failure']?.fallback ?? [];

      expect(fallback[0]['on-failure']).toEqual({ continue: true });
    });

    it('does not let one batch that cannot be started stop the others', () => {
      expect(stepByName('start_batch')['on-failure']).toEqual({ continue: true });
    });
  });

  describe('sweep output', () => {
    it('emits exactly the declared outputs, so an idle sweep can be told from a blocked one', () => {
      const emitted = Object.keys(stepByName('emit_result').with ?? {}).sort();

      expect(emitted).toEqual(rendered.outputs.map(({ name }) => name).sort());
      expect(emitted).toContain('skip_reason');
      expect(emitted).toContain('aged_out_alerts');
    });
  });

  // Triage must not depend on the standalone Alert Analysis feature: its workflow goes away, and a
  // space that turns the feature off must keep triaging. The one thing the sweep still takes from
  // it is the tag prefix, through a step that fails open (see `analysis tag prefix bridge`).
  describe('independence from the standalone Alert Analysis feature', () => {
    it.each([
      ['the sweep', FLOOR_ALERT_TRIAGE_YAML],
      ['the batch', FLOOR_ALERT_TRIAGE_BATCH_YAML],
    ])('%s reads no enabled flag and calls no standalone workflow', (_label, yaml) => {
      expect(yaml).not.toContain('system-security-alert-analysis');
      expect(yaml).not.toContain('workflowEnabled');
    });

    it('has a batch that reads no Alert Analysis setting', () => {
      expect(FLOOR_ALERT_TRIAGE_BATCH_YAML).not.toContain('runtime_config');
    });

    it('has no step that aborts the sweep when Alert Analysis is off', () => {
      const names = allSteps.map(({ name }) => name);
      expect(names).not.toContain('fetch_analysis_runtime_config');
      expect(names).not.toContain('require_analysis_enabled');
    });
  });

  // Until the standalone feature is removed, a space can set its own tag prefix and the standalone
  // workflow keeps tagging alerts with it. Without the prefix the sweep classifies those alerts
  // again: double model spend and duplicate notes. The read fails open, so a wrong request would
  // quietly fall back to the default prefix everywhere; the request is pinned here for that reason.
  describe('analysis tag prefix bridge', () => {
    const STEP = 'read_analysis_tag_prefix';
    const PLANNER_STEPS = ['match_fp_decisions', 'plan_sweep'];
    const engine = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
    const renderPrefix = (stepName: string, output: unknown): string =>
      engine.parseAndRenderSync(String(stepByName(stepName).with?.analysis_tag_prefix), {
        steps: { [STEP]: { output } },
      });

    it('requests the Alert Analysis runtime config of the sweep space', () => {
      const { type, with: request } = stepByName(STEP);
      expect(type).toBe('kibana.request');
      expect(request?.method).toBe('GET');
      expect(request?.path).toBe(
        '/s/{{ workflow.spaceId }}/internal/security_solution/alert_analysis_workflow/runtime_config'
      );
      // ALERT_ANALYSIS_WORKFLOW_API_VERSION in security_solution `common/workflows/alert_analysis_workflow.ts`.
      // A wrong version is a 400 on every run that the fail-open step would hide.
      expect((request?.headers as Record<string, string>)['elastic-api-version']).toBe('1');
    });

    // One failed read would fall back to the default prefix and, in a space with a custom one,
    // analyse again what the standalone feature already did. `continue` keeps a route that stays gone from ever failing the sweep. The
    // engine counts `max-attempts` as retries, so 2 is three requests.
    it('retries a failed read twice, then never fails the sweep', () => {
      const onFailure = stepByName(STEP)['on-failure'];
      expect(onFailure?.retry).toEqual({ 'max-attempts': 2, delay: '5s' });
      expect(onFailure?.continue).toBe(true);
    });

    it('is used by the two planner steps and nothing else, and only for the prefix', () => {
      const uses = allSteps
        .filter(({ name }) => name !== STEP)
        .flatMap((step) => {
          const { steps: _children, ...ownFields } = step;
          return JSON.stringify(ownFields).match(/steps\.read_analysis_tag_prefix[^"}| ]*/g) ?? [];
        });
      expect(uses).toEqual([`steps.${STEP}.output.tagPrefix`, `steps.${STEP}.output.tagPrefix`]);
      PLANNER_STEPS.forEach((name) =>
        expect(JSON.stringify(stepByName(name).with?.analysis_tag_prefix)).toContain(
          `steps.${STEP}.output.tagPrefix`
        )
      );
    });

    it.each(PLANNER_STEPS)('passes the prefix of the space to %s', (stepName) => {
      expect(renderPrefix(stepName, { tagPrefix: 'custom-aa' })).toBe('custom-aa');
    });

    it.each(PLANNER_STEPS)(
      'passes the default prefix to %s when the read failed or returned none',
      (stepName) => {
        expect(renderPrefix(stepName, null)).toBe('alert-analysis');
        expect(renderPrefix(stepName, { tagPrefix: '' })).toBe('alert-analysis');
      }
    );
  });
});
