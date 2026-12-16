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
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW,
  ALERTZERO_HUNT_WORKFLOW,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
} from '.';
import { createWorkflowLiquidEngine } from '../../../../common/utils';

// The raw `parse(yaml)` tree: the workflow schema strips the `with` fields read here.
type Templates = Record<string, string>;

interface YamlStep<With> {
  name: string;
  with?: With;
  steps?: Array<YamlStep<With>>;
}

interface YamlWorkflow<With> {
  steps: Array<YamlStep<With>>;
}

const flatten = <With>(steps: Array<YamlStep<With>>): Array<YamlStep<With>> =>
  steps.flatMap((step) => [step, ...flatten(step.steps ?? [])]);

const withOf = <With>(workflow: YamlWorkflow<With>, name: string): With => {
  const step = flatten(workflow.steps).find((candidate) => candidate.name === name);
  if (!step?.with) {
    throw new Error(`No step ${name} with a with block`);
  }
  return step.with;
};

const hunt = parse(ALERTZERO_HUNT_WORKFLOW.yaml) as YamlWorkflow<Templates>;
const worker = parse(
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW.yamlTemplate({
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '4h',
  })
) as YamlWorkflow<{ inputs: Templates }>;
const packageReport = parse(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW.yaml) as YamlWorkflow<Templates>;

const evaluateExpression = (expression: string, context: Record<string, unknown>): unknown => {
  const trimmed = expression.trim();
  if (!(trimmed.startsWith('${{') && trimmed.endsWith('}}'))) {
    throw new Error(`Expected \${{ }} expression, got: ${expression}`);
  }
  return createWorkflowLiquidEngine().evalValueSync(trimmed.slice(3, -2).trim(), context);
};

const resultVariables = withOf(hunt, 'resolve_result_status');
const huntOutput = withOf(hunt, 'emit_result');
const workerPackagingInputs = withOf(worker, 'package_report').inputs;
const packagingStepInputs = withOf(packageReport, 'decide_and_package');

/**
 * Follows one value from the hunt child's result variables through its output, the Worker's
 * packaging call and the packaging child into the `hunt.packageReport` step input.
 */
const handedToPackaging = ({
  variable,
  output,
  input,
  huntSteps,
}: {
  variable: string;
  output: string;
  input: string;
  huntSteps: Record<string, unknown>;
}): unknown => {
  const resolved = evaluateExpression(resultVariables[variable], { steps: huntSteps });
  const emitted = evaluateExpression(huntOutput[output], {
    variables: { [variable]: resolved },
  });
  const forwarded = evaluateExpression(workerPackagingInputs[input], {
    steps: { hunt: { output: { [output]: emitted } } },
  });
  return evaluateExpression(packagingStepInputs[input], { inputs: { [input]: forwarded } });
};

describe('Hunt Watch: what the hunt child tells packaging', () => {
  describe('the expected finding count', () => {
    const expectedSseCount = (sse: unknown[] | undefined) =>
      handedToPackaging({
        variable: 'result_sse_count',
        output: 'sse_count',
        input: 'expectedSseCount',
        huntSteps: {
          read_hunt_result: { output: { data: { state: 'completed', result: { sse } } } },
        },
      });

    it.each([
      ['three findings', [{}, {}, {}], 3],
      ['no findings', undefined, 0],
    ])('is the size of the coordinator sse array when it prepared %s', (_label, sse, count) => {
      expect(expectedSseCount(sse)).toBe(count);
    });
  });

  describe('whether the run has a confirmed hit', () => {
    const hasConfirmedHit = (huntSteps: Record<string, unknown>) =>
      handedToPackaging({
        variable: 'result_hit',
        output: 'hit',
        input: 'hasConfirmedHit',
        huntSteps,
      });

    const finished = (completeness: string) => ({
      output: { data: { state: 'completed', result: { has_confirmed_hit: false, completeness } } },
    });
    const keptHitWrite = (settledByCap: boolean) => ({
      output: { acknowledged: true, settledByCap, keptHit: true, recorded: true },
    });

    it.each([
      ['complete', false],
      ['incomplete_retryable', false],
      ['incomplete_retryable', true],
      ['incomplete_final', false],
    ])(
      'is no hit for a finished %s run that confirmed nothing (settled by a bound: %s), even when the report keeps an earlier hit',
      (completeness, settledByCap) => {
        expect(
          hasConfirmedHit({
            read_hunt_result: finished(completeness),
            write_evidence: keptHitWrite(settledByCap),
          })
        ).toBe(false);
      }
    );

    it('is the kept hit for a poll give-up on a report that keeps an earlier hit', () => {
      expect(
        hasConfirmedHit({
          read_hunt_result: { output: { data: { state: 'running' } } },
          write_evidence_gave_up: keptHitWrite(true),
        })
      ).toBe(true);
    });
  });
});
