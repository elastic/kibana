/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import {
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW,
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW,
  ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW,
  ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID,
  ALERTZERO_HUNT_WORKFLOW,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
} from '.';
import { parseDuration } from '../../../../common/utils';
import { evalGuard, renderValue, stepNamed, topLevelSteps } from '../worker_reports.test_helpers';

interface ChildDocument {
  triggers: Array<{
    inputs: {
      properties: Record<string, { type: string }>;
      required: string[];
      additionalProperties: boolean;
    };
  }>;
  outputs: Array<{ name: string; type: string }>;
}

const worker = topLevelSteps(
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW.yamlTemplate({
    autonomyLevel: 'assisted',
    scheduleInterval: '4h',
    settingsVersion: 1,
  })
);
const branch = stepNamed(worker, 'report_fan_out').steps ?? [];
const gateSteps = topLevelSteps(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW.yaml);

const renderAll = (step: { with?: Record<string, unknown> }, context: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(step.with ?? {}).map(([key, value]) => [key, renderValue(value, context)])
  );

const gateContext = (technologyGate?: { output?: unknown }): Record<string, unknown> => ({
  steps: { technology_gate: technologyGate ?? {} },
});

describe('Hunt Watch technology gate child (hunt_technology_gate.yaml)', () => {
  const document = parse(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW.yaml) as ChildDocument;

  it('is a billable, enforced child of the hunt set', () => {
    expect(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW.billable).toBe(true);
    expect(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW.id).toBe('system-security-hunt-technology-gate');
  });

  it('accepts only the inputs the route takes, and declares an array for checked', () => {
    const [{ inputs }] = document.triggers;

    expect(Object.keys(inputs.properties).sort()).toEqual(['reportId', 'tier2_when', 'trigger']);
    expect(inputs.required.sort()).toEqual(['reportId', 'tier2_when', 'trigger']);
    expect(inputs.additionalProperties).toBe(false);
    expect(document.outputs.find(({ name }) => name === 'checked')?.type).toBe('array');
  });

  it('puts the timeout and continue-on-failure on the request, which is legal inside a child', () => {
    const request = stepNamed(gateSteps, 'check_technology');

    expect(request.type).toBe('kibana.request');
    expect(request['on-failure']).toEqual({ continue: true });
    // Longer than the route's own 45 s decision deadline, so a slow decision is cut by the
    // route first and answers `unknown`.
    expect(parseDuration((request as { timeout?: string }).timeout ?? '0s')).toBeGreaterThan(
      45_000
    );
  });

  it.each([
    ['a 404 or a timeout (no output)', undefined],
    ['an empty body', { output: {} }],
    ['an error object', { error: { message: 'HTTP 404' } }],
  ])('finishes with outcome unknown and empty strings for %s', (_scenario, request) => {
    expect(
      renderAll(stepNamed(gateSteps, 'resolve_gate'), {
        steps: { check_technology: request ?? {} },
      })
    ).toEqual({ gate_outcome: 'unknown', gate_technology: '', gate_why: '', gate_checked: [] });
  });

  it('passes a decided answer through', () => {
    const output = {
      outcome: 'no_data',
      technology: 'Fortinet FortiGate',
      why: 'no data',
      checked: ['3 index patterns'],
    };

    expect(
      renderAll(stepNamed(gateSteps, 'resolve_gate'), { steps: { check_technology: { output } } })
    ).toEqual({
      gate_outcome: 'no_data',
      gate_technology: 'Fortinet FortiGate',
      gate_why: 'no data',
      gate_checked: ['3 index patterns'],
    });
  });
});

describe('Hunt Watch Worker and the technology gate', () => {
  it('runs the gate first in each branch, with the sweep trigger mode and Behavior Hunt setting', () => {
    const [first, second] = branch;

    expect(first.name).toBe('technology_gate');
    expect(first.with?.['workflow-id']).toBe(ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID);
    expect(Object.keys(first.with?.inputs as Record<string, unknown>).sort()).toEqual([
      'reportId',
      'tier2_when',
      'trigger',
    ]);
    expect(second.name).toBe('find_or_create_investigation');
  });

  it('keeps flow control off every step of the branch body, which the engine rejects', () => {
    for (const step of branch) {
      expect(step).not.toHaveProperty('on-failure');
      expect(step).not.toHaveProperty('if');
      expect(step).not.toHaveProperty('timeout');
    }
  });

  it.each(['find_or_create_investigation', 'hunt', 'package_report'])(
    'passes skip to %s, true only when the gate answered no_data',
    (name) => {
      const { skip } = stepNamed(branch, name).with?.inputs as { skip: string };

      expect(
        [
          { output: { outcome: 'no_data' } },
          { output: { outcome: 'unknown' } },
          { output: { outcome: 'applicable' } },
          { output: {} },
          undefined,
        ].map((gate) => renderValue(skip, gateContext(gate)))
      ).toEqual([true, false, false, false, false]);
    }
  );

  it('derives not_applicable for a skipped report and the old outcomes otherwise', () => {
    const { outcome } = stepNamed(branch, 'resolve_run_outcome').with as { outcome: string };
    const render = (hunt: Record<string, unknown>, packageReport: Record<string, unknown> = {}) =>
      renderValue(outcome, {
        steps: { hunt: { output: hunt }, package_report: { output: packageReport } },
      });

    expect([
      render({ status: 'not_applicable' }, { status: 'not_applicable' }),
      render({ status: 'failed' }),
      render({ status: 'partial' }),
      render({ status: 'success' }, { status: 'run_incomplete' }),
      render({ status: 'success' }, { status: 'success' }),
    ]).toEqual(['not_applicable', 'failed', 'partial', 'partial', 'completed']);
  });

  it('records which report was skipped and why on the branch result', () => {
    const { not_applicable_reason: reason, report_id: reportId } = stepNamed(
      branch,
      'record_report_outcome'
    ).with as Record<string, string>;
    const context = {
      foreach: { item: 'report-1' },
      steps: {
        resolve_run_outcome: { output: { outcome: 'not_applicable' } },
        technology_gate: {
          output: { outcome: 'no_data', technology: 'Fortinet FortiGate', checked: ['x'] },
        },
      },
    };

    expect([renderValue(reportId, context), renderValue(reason, context)]).toEqual([
      'report-1',
      'no data for Fortinet FortiGate',
    ]);
    expect(
      renderValue(reason, {
        ...context,
        steps: { ...context.steps, resolve_run_outcome: { output: { outcome: 'completed' } } },
      })
    ).toBe('');
  });
});

describe('Hunt Watch children asked to skip', () => {
  const skipContext = { inputs: { skip: true, investigationConversationId: '' }, steps: {} };

  it('find_or_create_investigation makes no request and answers not_applicable', () => {
    const steps = topLevelSteps(ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW.yaml);

    expect(evalGuard(stepNamed(steps, 'find_or_create'), skipContext)).toBe(false);
    expect(evalGuard(stepNamed(steps, 'find_or_create'), { inputs: {}, steps: {} })).toBe(true);
    expect(renderAll(stepNamed(steps, 'resolve_result_status'), skipContext)).toEqual({
      result_status: 'not_applicable',
    });
  });

  it('hunt answers not_applicable with a reason and headline, and never calls the coordinator', () => {
    const steps = topLevelSteps(ALERTZERO_HUNT_WORKFLOW.yaml);
    const resolved = renderAll(stepNamed(steps, 'resolve_result_status'), skipContext);

    expect(evalGuard(stepNamed(steps, 'run_hunt_coordinator'), skipContext)).toBe(false);
    expect(resolved.result_status).toBe('not_applicable');
    expect(resolved.result_reason).toContain('no data for the technology');
    expect(resolved.result_headline).toContain('no data');
  });

  it.each([
    ['hunt', ALERTZERO_HUNT_WORKFLOW, 'run_hunt_coordinator'],
    ['hunt_package_report', ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW, 'decide_and_package'],
  ] as const)(
    '%s stays skipped when an Investigation id is passed along with skip',
    (_name, definition, stepName) => {
      const steps = topLevelSteps(definition.yaml);
      const context = { inputs: { skip: true, investigationConversationId: 'conv-1' }, steps: {} };

      expect(evalGuard(stepNamed(steps, stepName), context)).toBe(false);
      expect(
        evalGuard(stepNamed(steps, stepName), {
          inputs: { investigationConversationId: 'conv-1' },
          steps: {},
        })
      ).toBe(true);
    }
  );

  it('package_report answers not_applicable and sends no hunt_report_completed event', () => {
    const steps = topLevelSteps(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW.yaml);
    const context = {
      ...skipContext,
      inputs: { ...skipContext.inputs, huntStatus: 'not_applicable' },
    };

    expect(renderAll(stepNamed(steps, 'resolve_package_status'), context)).toEqual({
      package_status: 'not_applicable',
      package_reason: '',
    });
    expect(evalGuard(stepNamed(steps, 'report_report_completed'), context)).toBe(false);
    expect(
      evalGuard(stepNamed(steps, 'report_report_completed'), {
        inputs: { huntStatus: 'success' },
        steps: {},
      })
    ).toBe(true);
  });

  it.each([
    ['find_or_create_investigation', ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW],
    ['hunt', ALERTZERO_HUNT_WORKFLOW],
    ['package_report', ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW],
  ] as const)('%s declares an optional boolean skip input', (_name, definition) => {
    const { triggers } = parse(definition.yaml) as ChildDocument;
    const [{ inputs }] = triggers;

    expect(inputs.properties.skip).toMatchObject({ type: 'boolean' });
    expect(inputs.required).not.toContain('skip');
    expect(inputs.additionalProperties).toBe(false);
  });
});
