/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ExecutionStatus } from '@kbn/workflows/types/latest';
import type { WorkflowsApiService } from '../../../common/apis/workflows';
import { spaceTest } from '../../fixtures';

/**
 * Iterations of record + append. Each append reads `variables` and stores the
 * whole array again, which is the nightly benchmark shape. Enough iterations
 * that reloading every earlier data.set output dominates the run.
 */
const ITEM_COUNT = 1000;
/**
 * Ceiling for a run that keeps data.set outputs in memory. The loop is long
 * enough to flush at least once. On a local Scout stack, 1000 iterations
 * finish in about 6s with that keep and about 70s when every later step
 * reloads the earlier outputs. This sits between the two.
 */
const MAX_DURATION_MS = 30_000;
/** Wait long enough for the slow path to finish so the duration assertion is what fails. */
const RUN_TIMEOUT_MS = 180_000;

const ITEMS = Array.from({ length: ITEM_COUNT }, (_, index) => index + 1);

const ACCUMULATION_YAML = `
name: data.set accumulation
enabled: true
description: Append one value per iteration, the same shape as a benchmark nightly run
triggers:
  - type: manual
consts:
  items: [${ITEMS.join(', ')}]
outputs:
  - name: results
    type: array
  - name: count
    type: number
steps:
  - name: init
    type: data.set
    with:
      results: []
      last: 0
  - name: rounds
    type: foreach
    foreach: "\${{ consts.items }}"
    steps:
      - name: record
        type: data.set
        with:
          last: "\${{ foreach.item }}"
          count: "\${{ variables.results | size }}"
      - name: append
        type: data.set
        with:
          results: "\${{ variables.results | push: variables.last }}"
  - name: publish
    type: workflow.output
    with:
      results: "\${{ variables.results }}"
      count: "\${{ variables.results | size }}"
`;

spaceTest.describe(
  'data.set accumulation performance',
  { tag: tags.performance },
  () => {
    let workflowsApi: WorkflowsApiService;
    let workflowId: string;

    spaceTest.beforeAll(async ({ apiServices }) => {
      workflowsApi = apiServices.workflowsApi;
      const workflow = await workflowsApi.create(ACCUMULATION_YAML);
      workflowId = workflow.id;
    });

    spaceTest.afterAll(async () => {
      if (workflowId) {
        await workflowsApi.hardDelete(workflowId);
      }
    });

    spaceTest('accumulates every iteration within the duration budget', async () => {
      spaceTest.setTimeout(RUN_TIMEOUT_MS + 30_000);

      const { workflowExecutionId } = await workflowsApi.run(workflowId, {});
      const execution = await workflowsApi.waitForTermination({
        workflowExecutionId,
        timeout: RUN_TIMEOUT_MS,
      });
      if (!execution) {
        throw new Error(`Execution ${workflowExecutionId} was not found`);
      }
      expect(execution.status, JSON.stringify(execution.error)).toBe(ExecutionStatus.COMPLETED);

      const durationMs =
        execution.duration ??
        new Date(execution.finishedAt).getTime() - new Date(execution.startedAt).getTime();
      const output = execution.context?.output as
        | { results?: number[]; count?: number }
        | undefined;
      expect(output?.count).toBe(ITEM_COUNT);
      expect(output?.results).toStrictEqual(ITEMS);
      expect(durationMs).toBeLessThan(MAX_DURATION_MS);
    });
  }
);
