/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW,
  ALERTZERO_HUNT_WORKFLOW,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
} from '.';
import type { ManagedWorkflowDefinition } from '../../..';
import { allSteps, renderValue, stepNamed, stepsOf } from '../worker_reports.test_helpers';

type Templates = Record<string, unknown>;

const withOf = (definition: ManagedWorkflowDefinition, name: string): Templates =>
  stepNamed(allSteps(stepsOf(definition)), name).with ?? {};

const resultVariables = withOf(ALERTZERO_HUNT_WORKFLOW, 'resolve_result_status');
const huntOutput = withOf(ALERTZERO_HUNT_WORKFLOW, 'emit_result');
const workerPackagingInputs = withOf(
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
  'package_report'
).inputs as Templates;
const packagingStepInputs = withOf(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW, 'decide_and_package');

/**
 * Follows one value from the hunt child's result variables through its output, the Worker's
 * packaging call and the packaging child into the `hunt.packageReport` step input.
 */
const handedToPackaging = (
  { variable, output, input }: { variable: string; output: string; input: string },
  huntSteps: Templates
): unknown => {
  const resolved = renderValue(resultVariables[variable], { steps: huntSteps });
  const emitted = renderValue(huntOutput[output], { variables: { [variable]: resolved } });
  const forwarded = renderValue(workerPackagingInputs[input], {
    steps: { hunt: { output: { [output]: emitted } } },
  });
  return renderValue(packagingStepInputs[input], { inputs: { [input]: forwarded } });
};

const SSE_COUNT = { variable: 'result_sse_count', output: 'sse_count', input: 'expectedSseCount' };
const HIT = { variable: 'result_hit', output: 'hit', input: 'hasConfirmedHit' };

const finished = (result: Templates) => ({
  read_hunt_result: { output: { data: { state: 'completed', result } } },
});
const finishedWithoutHit = (completeness: string) =>
  finished({ has_confirmed_hit: false, completeness });
const keptHitWrite = (settledByCap: boolean) => ({
  output: { acknowledged: true, settledByCap, keptHit: true, recorded: true },
});

describe('Hunt Watch: what the hunt child tells packaging', () => {
  it.each([
    [
      'the size of the coordinator sse array when it prepared three findings',
      finished({ sse: [{}, {}, {}] }),
      3,
    ],
    ['0 when it prepared no findings', finished({}), 0],
  ])('expects, for the finding count, %s', (_label, huntSteps, count) => {
    expect(handedToPackaging(SSE_COUNT, huntSteps)).toBe(count);
  });

  it.each([
    ['complete', false],
    ['incomplete_retryable', false],
    ['incomplete_retryable', true],
    ['incomplete_final', false],
  ])(
    'reports no hit for a finished %s run that confirmed nothing (settled by a bound: %s), even when the report keeps an earlier hit',
    (completeness, settledByCap) => {
      expect(
        handedToPackaging(HIT, {
          ...finishedWithoutHit(completeness),
          write_evidence: keptHitWrite(settledByCap),
        })
      ).toBe(false);
    }
  );

  it('reports the kept hit for a poll give-up on a report that keeps an earlier hit', () => {
    expect(
      handedToPackaging(HIT, {
        read_hunt_result: { output: { data: { state: 'running' } } },
        write_evidence_gave_up: keptHitWrite(true),
      })
    ).toBe(true);
  });
});
