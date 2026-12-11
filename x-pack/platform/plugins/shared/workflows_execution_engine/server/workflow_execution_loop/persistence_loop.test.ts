/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { flushIoAndSteps, flushState, persistenceLoop } from './persistence_loop';
import type { WorkflowExecutionLoopParams } from './types';
import { setWriteIoToStream } from '../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import { createMockWorkflowExecutionCursor } from '../workflow_context_manager/mocks/workflow_execution_cursor.mock';

const makeParams = (
  overrides: Partial<{
    isExecuting: boolean;
    flushDelay?: number;
  }> = {}
): jest.Mocked<WorkflowExecutionLoopParams> => {
  const { isExecuting = true, flushDelay = 0 } = overrides;
  const workflowExecutionCursor = createMockWorkflowExecutionCursor({ isExecuting });
  return {
    workflowExecutionCursor,
    workflowRuntime: {
      executionCursor: workflowExecutionCursor,
    },
    stepIoService: {
      getOutputSizeStats: jest.fn().mockReturnValue({ totalBytes: 0, stepCount: 0 }),
      takePendingForStepWrite: jest.fn().mockReturnValue([]),
      settleStepWrite: jest.fn(),
      flush: jest
        .fn()
        .mockImplementation(() =>
          flushDelay > 0
            ? new Promise<void>((resolve) => setTimeout(resolve, flushDelay))
            : Promise.resolve()
        ),
    },
    workflowExecutionState: {
      flushWorkflowAndSteps: jest.fn().mockResolvedValue(undefined),
      getWorkflowExecutionStatus: jest.fn().mockReturnValue(ExecutionStatus.RUNNING),
      getWorkflowExecution: jest.fn().mockReturnValue({ status: ExecutionStatus.RUNNING }),
      updateWorkflowExecution: jest.fn(),
    },
    eventQueue: {
      flush: jest.fn().mockResolvedValue(undefined),
    },
    signal: new AbortController().signal,
  } as unknown as jest.Mocked<WorkflowExecutionLoopParams>;
};

describe('persistenceLoop', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    setWriteIoToStream(true);
  });

  afterEach(() => {
    jest.useRealTimers();
    setWriteIoToStream(false);
  });

  it('exits immediately when the execution cursor is not executing', async () => {
    const params = makeParams({ isExecuting: false });
    await persistenceLoop(params);
    expect(params.workflowExecutionState.flushWorkflowAndSteps).not.toHaveBeenCalled();
  });

  it('exits when the persistenceAbortSignal fires during the wait interval', async () => {
    const abortController = new AbortController();
    const params = makeParams({ isExecuting: true });

    const loopPromise = persistenceLoop(params, abortController.signal);

    // Flush is synchronous (0 ms delay), so after one tick it's waiting on the 500 ms interval.
    // Advance timers a little, then abort.
    jest.advanceTimersByTime(100);
    abortController.abort();
    jest.advanceTimersByTime(500);

    await expect(loopPromise).resolves.toBeUndefined();
  });

  it('passes the task abort signal to workflow log flushes', async () => {
    const abortController = new AbortController();
    const params = makeParams({ isExecuting: true });

    const loopPromise = persistenceLoop(params, abortController.signal);

    expect(params.eventQueue.flush).toHaveBeenCalledWith({
      signal: params.signal,
    });

    abortController.abort();
    jest.advanceTimersByTime(500);

    await expect(loopPromise).resolves.toBeUndefined();
  });

  it('does not cause an unhandled rejection when abort fires during flushState', async () => {
    // This is the core regression test for the crash:
    // If persistenceAbortController.abort() fires while `await flushState()` is running
    // (i.e. outside the Promise.race try-catch), it must NOT produce an unhandled rejection.

    const abortController = new AbortController();

    // flushState takes 50 ms — long enough for us to fire abort mid-flush
    const params = makeParams({ isExecuting: true, flushDelay: 50 });

    const unhandledRejectionSpy = jest.fn();
    process.on('unhandledRejection', unhandledRejectionSpy);

    const loopPromise = persistenceLoop(params, abortController.signal);

    // Fire abort while flush is in progress (before the 50 ms resolve)
    jest.advanceTimersByTime(10);
    abortController.abort();

    // Let flush complete and the loop settle
    jest.advanceTimersByTime(500);
    await loopPromise;

    // Give Node.js one more microtask tick to surface any unhandled rejection
    await Promise.resolve();

    expect(unhandledRejectionSpy).not.toHaveBeenCalled();

    process.off('unhandledRejection', unhandledRejectionSpy);
  });

  it('writes step metadata only after the IO flush settles', async () => {
    let resolveIo: () => void = () => {};
    const params = makeParams({ isExecuting: true });
    (params.stepIoService.flush as jest.Mock).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveIo = resolve;
        })
    );

    const abortController = new AbortController();
    const loopPromise = persistenceLoop(params, abortController.signal);

    expect(params.eventQueue.flush).toHaveBeenCalledWith({
      signal: params.signal,
    });
    expect(params.workflowExecutionState.flushWorkflowAndSteps).not.toHaveBeenCalled();

    resolveIo();
    await Promise.resolve();
    await Promise.resolve();

    expect(params.workflowExecutionState.flushWorkflowAndSteps).toHaveBeenCalledTimes(1);

    abortController.abort();
    jest.advanceTimersByTime(500);
    await expect(loopPromise).resolves.toBeUndefined();
  });

  it('exits when the persistenceAbortSignal is already aborted before the loop starts', async () => {
    const abortController = new AbortController();
    abortController.abort();

    const params = makeParams({ isExecuting: true });
    await persistenceLoop(params, abortController.signal);

    // The loop should return immediately without flushing
    expect(params.workflowExecutionState.flushWorkflowAndSteps).not.toHaveBeenCalled();
  });

  it('stores IO before writing the workflow document', async () => {
    const params = makeParams({ isExecuting: false });
    const order: string[] = [];
    (params.workflowExecutionState.getWorkflowExecutionStatus as jest.Mock).mockReturnValue(
      ExecutionStatus.COMPLETED
    );
    (params.stepIoService.flush as jest.Mock).mockImplementation(async () => {
      order.push('io');
    });
    (params.workflowExecutionState.flushWorkflowAndSteps as jest.Mock).mockImplementation(
      async () => {
        order.push('state');
      }
    );

    await flushState(params);

    expect(order).toEqual(['io', 'state']);
    expect(params.stepIoService.flush).toHaveBeenCalledTimes(1);
    expect(params.workflowExecutionCursor.stop).not.toHaveBeenCalled();
    expect(params.workflowExecutionCursor.captureError).not.toHaveBeenCalled();
  });

  it('writes the workflow document when a terminal flush cannot store the queued IO', async () => {
    const params = makeParams({ isExecuting: false });
    const order: string[] = [];
    (params.workflowExecutionState.getWorkflowExecutionStatus as jest.Mock).mockReturnValue(
      ExecutionStatus.COMPLETED
    );
    (params.workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
      status: ExecutionStatus.COMPLETED,
    });
    (params.stepIoService.flush as jest.Mock).mockImplementation(async () => {
      order.push('io');
      throw new Error('store failed');
    });
    (params.workflowExecutionState.updateWorkflowExecution as jest.Mock).mockImplementation(() => {
      order.push('error');
    });
    (params.workflowExecutionState.flushWorkflowAndSteps as jest.Mock).mockImplementation(
      async () => {
        order.push('state');
      }
    );

    await flushState(params);

    expect(order).toEqual(['io', 'error', 'state']);
    expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
      status: ExecutionStatus.FAILED,
      error: {
        type: 'ExecutionIoPersistError',
        message: 'Failed to store step input or output',
        retryable: false,
        details: { cause: {} },
      },
    });
    expect(params.workflowExecutionCursor.stop).toHaveBeenCalled();
    expect(params.workflowExecutionCursor.error).toEqual(
      expect.objectContaining({
        type: 'ExecutionIoPersistError',
        message: 'Failed to store step input or output',
        retryable: false,
        details: { cause: {} },
      })
    );
  });

  it('fails a running execution when a flush cannot store the queued IO', async () => {
    const params = makeParams({ isExecuting: true });
    (params.workflowExecutionState.getWorkflowExecutionStatus as jest.Mock).mockReturnValue(
      ExecutionStatus.RUNNING
    );
    (params.stepIoService.flush as jest.Mock).mockRejectedValue(new Error('store failed'));

    await flushState(params);

    expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
      status: ExecutionStatus.FAILED,
      error: {
        type: 'ExecutionIoPersistError',
        message: 'Failed to store step input or output',
        retryable: false,
        details: { cause: {} },
      },
    });
    expect(params.workflowExecutionState.flushWorkflowAndSteps).toHaveBeenCalled();
    expect(params.workflowExecutionCursor.stop).toHaveBeenCalled();
    expect(params.workflowExecutionCursor.error).toEqual(
      expect.objectContaining({
        type: 'ExecutionIoPersistError',
        message: 'Failed to store step input or output',
        retryable: false,
        details: { cause: {} },
      })
    );
  });

  it('records only the HTTP status when an IO write fails', async () => {
    const params = makeParams({ isExecuting: true });
    (params.workflowExecutionState.getWorkflowExecutionStatus as jest.Mock).mockReturnValue(
      ExecutionStatus.RUNNING
    );
    const failure = Object.assign(new Error('rejected document {"token":"secret"}'), {
      statusCode: 429,
    });
    (params.stepIoService.flush as jest.Mock).mockRejectedValue(failure);

    await flushState(params);

    const error = (params.workflowExecutionState.updateWorkflowExecution as jest.Mock).mock
      .calls[0][0].error;
    expect(error.details).toEqual({ cause: { status: 429 } });
    expect(JSON.stringify(error)).not.toContain('secret');
  });
});

describe('flushIoAndSteps with IO on step documents', () => {
  const payload = {
    id: 'output:step-1',
    executionId: 'step-1',
    type: 'output' as const,
    value: { ok: true },
    '@timestamp': '2026-12-10T00:00:00.000Z',
  };

  it('sends queued payloads with the step write and does not call the IO stream', async () => {
    const params = makeParams({ isExecuting: true });
    (params.stepIoService.takePendingForStepWrite as jest.Mock).mockReturnValue([payload]);

    await flushIoAndSteps(params);

    expect(params.stepIoService.flush).not.toHaveBeenCalled();
    expect(params.workflowExecutionState.flushWorkflowAndSteps).toHaveBeenCalledTimes(1);
    expect(params.workflowExecutionState.flushWorkflowAndSteps).toHaveBeenCalledWith([payload]);
    expect(params.stepIoService.settleStepWrite).toHaveBeenCalledWith([payload]);
  });

  it('fails the execution and writes it when the payload write fails', async () => {
    const params = makeParams({ isExecuting: true });
    (params.stepIoService.takePendingForStepWrite as jest.Mock).mockReturnValue([payload]);
    (params.workflowExecutionState.flushWorkflowAndSteps as jest.Mock)
      .mockRejectedValueOnce(new Error('write failed'))
      .mockResolvedValueOnce(undefined);

    await flushIoAndSteps(params);

    expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.FAILED })
    );
    expect(params.workflowExecutionCursor.stop).toHaveBeenCalled();
    expect(params.workflowExecutionState.flushWorkflowAndSteps).toHaveBeenCalledTimes(2);
    expect(params.stepIoService.settleStepWrite).toHaveBeenCalledWith([payload]);
  });

  it('rethrows a metadata write failure when no payload was queued', async () => {
    const params = makeParams({ isExecuting: true });
    (params.workflowExecutionState.flushWorkflowAndSteps as jest.Mock).mockRejectedValueOnce(
      new Error('es down')
    );

    await expect(flushIoAndSteps(params)).rejects.toThrow('es down');
    expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
  });
});
