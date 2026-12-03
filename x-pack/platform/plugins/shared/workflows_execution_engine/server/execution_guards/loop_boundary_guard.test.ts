/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { createLoopBoundaryGuard } from './loop_boundary_guard';
import type { ExecutionGuard } from './types';

const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };
const execution = {
  id: 'exec-1',
  workflowId: 'wf-1',
  spaceId: 'space-a',
  triggeredBy: 'alert',
  usage,
} as unknown as EsWorkflowExecution;

describe('createLoopBoundaryGuard', () => {
  const logger = loggerMock.create();
  const params = { stepId: 'loop', loopType: 'foreach' as const, iteration: 2 };

  it('passes the execution id, loop step and the accumulated usage to the guard', async () => {
    const onLoopIteration = jest.fn().mockResolvedValue({ allow: true });
    const guards: ExecutionGuard[] = [{ id: 'g', onLoopIteration }];

    const result = await createLoopBoundaryGuard({ getGuards: () => guards, logger }).check({
      execution,
      ...params,
    });

    expect(result).toBeUndefined();
    expect(onLoopIteration).toHaveBeenCalledWith({
      workflowId: 'wf-1',
      spaceId: 'space-a',
      triggeredBy: 'alert',
      executionId: 'exec-1',
      stepId: 'loop',
      loopType: 'foreach',
      iteration: 2,
      usage,
    });
  });

  it('returns the refusal', async () => {
    const guards: ExecutionGuard[] = [
      { id: 'g', onLoopIteration: jest.fn().mockResolvedValue({ allow: false, reason: 'limit' }) },
    ];

    await expect(
      createLoopBoundaryGuard({ getGuards: () => guards, logger }).check({ execution, ...params })
    ).resolves.toEqual({ guardId: 'g', reason: 'limit' });
  });

  it.each(['isTestRun', 'isEphemeral'] as const)(
    'never calls guards for a run with %s',
    async (flag) => {
      const onLoopIteration = jest.fn();
      const guards: ExecutionGuard[] = [{ id: 'g', onLoopIteration }];

      await expect(
        createLoopBoundaryGuard({ getGuards: () => guards, logger }).check({
          execution: { ...execution, [flag]: true },
          ...params,
        })
      ).resolves.toBeUndefined();
      expect(onLoopIteration).not.toHaveBeenCalled();
    }
  );

  it('does nothing when no guard is registered', async () => {
    await expect(
      createLoopBoundaryGuard({ getGuards: () => [], logger }).check({ execution, ...params })
    ).resolves.toBeUndefined();
  });
});
