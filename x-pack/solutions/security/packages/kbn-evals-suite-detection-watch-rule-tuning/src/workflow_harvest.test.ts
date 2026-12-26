/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowExecutionDto } from '@kbn/workflows';
import { WORKER_FAILED_OUTPUT_STEP_ID, WORKER_OUTPUT_STEP_ID } from './constants';
import { assertHarvestSucceeded, readWorkerOutput } from './workflow_task';

const workerWith = (steps: Array<{ stepId: string; output?: unknown; error?: unknown }>) =>
  ({
    id: 'exec-worker-1',
    status: 'completed',
    stepExecutions: steps,
  }) as unknown as WorkflowExecutionDto;

const outputStep = (output: Record<string, unknown>, error?: string) => ({
  stepId: WORKER_OUTPUT_STEP_ID,
  output,
  ...(error ? { error } : {}),
});

describe('readWorkerOutput', () => {
  it('reads the counters the worker emitted', () => {
    const worker = workerWith([
      { stepId: 'fetch_rule', output: { rule_id: 'r1' } },
      outputStep({ reviews_requested: 2, reviews_approved: 1, harvest_failed: false }),
    ]);

    expect(readWorkerOutput(worker)).toMatchObject({
      reviews_requested: 2,
      reviews_approved: 1,
      harvest_failed: false,
    });
  });

  it('returns undefined when the worker never reached its output step', () => {
    expect(readWorkerOutput(workerWith([{ stepId: 'fetch_rule' }]))).toBeUndefined();
  });

  it('ignores a non-object output', () => {
    expect(readWorkerOutput(workerWith([outputStep({}, 'boom')]))).toBeDefined();
    expect(
      readWorkerOutput(workerWith([{ stepId: WORKER_OUTPUT_STEP_ID, output: 'nope' }]))
    ).toBeUndefined();
  });
});

describe('assertHarvestSucceeded', () => {
  it('returns the counters of a harvest that ran', () => {
    const worker = workerWith([outputStep({ reviews_requested: 3, harvest_failed: false })]);

    expect(assertHarvestSucceeded(worker)).toMatchObject({ reviews_requested: 3 });
  });

  it('THROWS with the sweep message when a source read failed', () => {
    // A failed read ends the sweep at its own output step, so `emit_result` never runs.
    const worker = workerWith([
      {
        stepId: WORKER_FAILED_OUTPUT_STEP_ID,
        output: {
          message: 'Could not read alerts: Unknown column [kibana.alert.workflow_tags]',
          reviews_requested: 0,
          harvest_failed: true,
        },
      },
    ]);

    expect(() => assertHarvestSucceeded(worker)).toThrow(/harvest_failed=true/);
    expect(() => assertHarvestSucceeded(worker)).toThrow(/Unknown column/);
  });

  it('does not throw for a sweep that harvested and found nothing to tune', () => {
    // A legitimate empty sweep: the harvest ran, it just matched no alert.
    const worker = workerWith([outputStep({ reviews_requested: 0, harvest_failed: false })]);

    expect(() => assertHarvestSucceeded(worker)).not.toThrow();
  });

  it('reads past the failed-output step that a healthy sweep skipped', () => {
    const worker = workerWith([
      { stepId: WORKER_FAILED_OUTPUT_STEP_ID },
      outputStep({ reviews_requested: 1, harvest_failed: false }),
    ]);

    expect(assertHarvestSucceeded(worker)).toMatchObject({ reviews_requested: 1 });
  });

  it('does not throw when the worker emitted no counters at all', () => {
    // No output step means an earlier failure; the child-lookup error reports that.
    expect(() => assertHarvestSucceeded(workerWith([{ stepId: 'fetch_rule' }]))).not.toThrow();
  });
});
