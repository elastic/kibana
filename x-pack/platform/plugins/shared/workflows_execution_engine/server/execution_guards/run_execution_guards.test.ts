/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { runLoopIterationGuards, runRunStartGuards } from './run_execution_guards';
import type { ExecutionGuard, LoopIterationContext, RunStartContext } from './types';

const runStartContext: RunStartContext = {
  workflowId: 'wf-1',
  spaceId: 'default',
  triggeredBy: 'scheduled',
};
const loopContext: LoopIterationContext = {
  ...runStartContext,
  executionId: 'exec-1',
  stepId: 'loop',
  loopType: 'foreach',
  iteration: 3,
  usage: undefined,
};

describe('runRunStartGuards', () => {
  const logger = loggerMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('admits the run without logging when there are no guards', async () => {
    await expect(
      runRunStartGuards({ guards: [], context: runStartContext, logger })
    ).resolves.toBeUndefined();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('admits the run when every guard allows', async () => {
    const guard: ExecutionGuard = {
      id: 'a',
      onRunStart: jest.fn().mockResolvedValue({ allow: true }),
    };

    await expect(
      runRunStartGuards({ guards: [guard], context: runStartContext, logger })
    ).resolves.toBeUndefined();
    expect(guard.onRunStart).toHaveBeenCalledWith(runStartContext);
  });

  it('returns the first refusal and does not call later guards', async () => {
    const first: ExecutionGuard = {
      id: 'first',
      onRunStart: jest.fn().mockResolvedValue({ allow: false, reason: 'over the limit' }),
    };
    const second: ExecutionGuard = { id: 'second', onRunStart: jest.fn() };

    await expect(
      runRunStartGuards({ guards: [first, second], context: runStartContext, logger })
    ).resolves.toEqual({ guardId: 'first', reason: 'over the limit' });
    expect(second.onRunStart).not.toHaveBeenCalled();
  });

  it('skips guards that only implement the loop hook', async () => {
    const loopOnly: ExecutionGuard = { id: 'loop-only', onLoopIteration: jest.fn() };

    await expect(
      runRunStartGuards({ guards: [loopOnly], context: runStartContext, logger })
    ).resolves.toBeUndefined();
    expect(loopOnly.onLoopIteration).not.toHaveBeenCalled();
  });

  it('fails open and logs one error naming the guard and workflow when a guard rejects', async () => {
    const broken: ExecutionGuard = {
      id: 'broken',
      onRunStart: jest.fn().mockRejectedValue(new Error('boom')),
    };
    const next: ExecutionGuard = {
      id: 'next',
      onRunStart: jest.fn().mockResolvedValue({ allow: false, reason: 'stop' }),
    };

    const result = await runRunStartGuards({
      guards: [broken, next],
      context: runStartContext,
      logger,
    });

    expect(result).toEqual({ guardId: 'next', reason: 'stop' });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('"broken"'));
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('workflow wf-1'));
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('fails open and logs when a guard throws synchronously', async () => {
    const broken: ExecutionGuard = {
      id: 'sync-broken',
      onRunStart: jest.fn(() => {
        throw new Error('sync boom');
      }),
    };

    await expect(
      runRunStartGuards({ guards: [broken], context: runStartContext, logger })
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('"sync-broken"'));
  });

  it('fails open and logs when a guard exceeds the timeout', async () => {
    jest.useFakeTimers();
    try {
      const slow: ExecutionGuard = {
        id: 'slow',
        onRunStart: jest.fn(() => new Promise<never>(() => {})),
      };

      const pending = runRunStartGuards({
        guards: [slow],
        context: runStartContext,
        logger,
        timeoutMs: 50,
      });
      await jest.advanceTimersByTimeAsync(50);

      await expect(pending).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('"slow"'));
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('timed out after 50ms'));
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('runLoopIterationGuards', () => {
  const logger = loggerMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the refusal of a guard that stops the loop', async () => {
    const guard: ExecutionGuard = {
      id: 'stopper',
      onLoopIteration: jest.fn().mockResolvedValue({ allow: false, reason: 'limit' }),
    };

    await expect(
      runLoopIterationGuards({ guards: [guard], context: loopContext, logger })
    ).resolves.toEqual({ guardId: 'stopper', reason: 'limit' });
    expect(guard.onLoopIteration).toHaveBeenCalledWith(loopContext);
  });

  it('logs the guard, execution and step when a guard rejects, and lets the loop continue', async () => {
    const broken: ExecutionGuard = {
      id: 'broken',
      onLoopIteration: jest.fn().mockRejectedValue(new Error('boom')),
    };

    await expect(
      runLoopIterationGuards({ guards: [broken], context: loopContext, logger })
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('"broken"'));
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('execution exec-1'));
  });
});
