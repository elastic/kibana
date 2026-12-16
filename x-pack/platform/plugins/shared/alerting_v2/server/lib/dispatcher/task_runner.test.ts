/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server/task';
import {
  createTaskRunError,
  TaskErrorSource,
  throwUnrecoverableError,
} from '@kbn/task-manager-plugin/server';
import { getErrorSource } from '@kbn/task-manager-plugin/server/task_running';
import type { DispatcherServiceContract } from './dispatcher';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import {
  createDispatcherConfigService,
  createDispatcherPipelineInput,
} from './fixtures/test_utils';
import { DispatcherTaskRunner } from './task_runner';

const createMockPipelineResult = () => ({
  completed: true,
  finalState: { input: createDispatcherPipelineInput() },
});

describe('DispatcherTaskRunner', () => {
  let dispatcherService: jest.Mocked<DispatcherServiceContract>;
  let runner: DispatcherTaskRunner;
  let signal: AbortSignal;

  // @ts-expect-error: not all fields are required for these tests
  const taskInstance: ConcreteTaskInstance = {
    id: 'task-1',
    params: {},
    state: {
      eventWatermark: '2026-01-22T07:30:00.000Z',
    },
    scheduledAt: new Date('2026-01-22T07:30:00.000Z'),
    startedAt: new Date('2026-01-22T07:30:00.000Z'),
  };

  beforeEach(() => {
    dispatcherService = { run: jest.fn() };
    runner = new DispatcherTaskRunner(
      dispatcherService,
      createDispatcherConfigService(),
      createLoggerService().loggerService
    );
    signal = new AbortController().signal;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('run', () => {
    it('maps task state to dispatcher params (eventWatermark, stuckTicks, backoffTicks, windowShrinkLevel)', async () => {
      const instanceWithCounters: ConcreteTaskInstance = {
        ...taskInstance,
        state: {
          eventWatermark: '2026-01-22T07:30:00.000Z',
          stuckTicks: 3,
          backoffTicks: 2,
          windowShrinkLevel: 4,
          transientFailingSince: '2026-01-22T06:00:00.000Z',
          lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
        },
      };

      dispatcherService.run.mockResolvedValue({
        startedAt: new Date('2026-01-22T07:45:00.000Z'),
        nextWatermark: new Date('2026-01-22T07:45:00.000Z'),
        nextStuckTicks: 0,
        nextBackoffTicks: 0,
        nextWindowShrinkLevel: 0,
        pipelineResult: createMockPipelineResult(),
      });

      await runner.run({ taskInstance: instanceWithCounters, signal });

      const [params] = dispatcherService.run.mock.calls[0];
      expect(params.signal).toBe(signal);
      expect(params.eventWatermark?.toISOString()).toBe('2026-01-22T07:30:00.000Z');
      expect(params.stuckTicks).toBe(3);
      expect(params.backoffTicks).toBe(2);
      expect(params.windowShrinkLevel).toBe(4);
      expect(params.transientFailingSince?.toISOString()).toBe('2026-01-22T06:00:00.000Z');
      expect(params.lastTransientHaltAt?.toISOString()).toBe('2026-01-22T07:29:00.000Z');
    });

    it('defaults stuckTicks, backoffTicks, and windowShrinkLevel to 0 when absent from task state', async () => {
      dispatcherService.run.mockResolvedValue({
        startedAt: new Date('2026-01-22T07:45:00.000Z'),
        nextWatermark: new Date('2026-01-22T07:45:00.000Z'),
        nextStuckTicks: 0,
        nextBackoffTicks: 0,
        nextWindowShrinkLevel: 0,
        pipelineResult: createMockPipelineResult(),
      });

      await runner.run({ taskInstance, signal });

      const [params] = dispatcherService.run.mock.calls[0];
      expect(params.stuckTicks).toBe(0);
      expect(params.backoffTicks).toBe(0);
      expect(params.windowShrinkLevel).toBe(0);
      expect(params.signal).toBe(signal);
      expect(params.taskId).toBe(taskInstance.id);
    });

    it('returns updated eventWatermark, stuckTicks, backoffTicks, and windowShrinkLevel without runAt when nextBackoffTicks is 0', async () => {
      dispatcherService.run.mockResolvedValue({
        startedAt: new Date('2026-01-22T07:45:00.000Z'),
        nextWatermark: new Date('2026-01-22T07:45:00.000Z'),
        nextStuckTicks: 2,
        nextBackoffTicks: 0,
        nextWindowShrinkLevel: 3,
        pipelineResult: createMockPipelineResult(),
      });

      const result = await runner.run({ taskInstance, signal });

      expect(result).toEqual({
        state: {
          eventWatermark: '2026-01-22T07:45:00.000Z',
          stuckTicks: 2,
          backoffTicks: 0,
          windowShrinkLevel: 3,
        },
      });
      expect(result).not.toHaveProperty('runAt');
    });

    it('persists the transient-failure streak returned by the dispatcher as ISO strings', async () => {
      dispatcherService.run.mockResolvedValue({
        startedAt: new Date('2026-01-22T07:45:00.000Z'),
        nextWatermark: new Date('2026-01-22T07:30:00.000Z'),
        nextStuckTicks: 0,
        nextBackoffTicks: 0,
        nextWindowShrinkLevel: 0,
        nextTransientFailingSince: new Date('2026-01-22T06:00:00.000Z'),
        nextLastTransientHaltAt: new Date('2026-01-22T07:46:00.000Z'),
        pipelineResult: createMockPipelineResult(),
      });

      const result = await runner.run({ taskInstance, signal });

      expect(result.state).toEqual(
        expect.objectContaining({
          transientFailingSince: '2026-01-22T06:00:00.000Z',
          lastTransientHaltAt: '2026-01-22T07:46:00.000Z',
        })
      );
    });

    it.each([
      { nextBackoffTicks: 1, elapsedMs: 45_000, expectedBackoffMs: 10_000 },
      { nextBackoffTicks: 2, elapsedMs: 45_000, expectedBackoffMs: 20_000 },
      { nextBackoffTicks: 3, elapsedMs: 45_000, expectedBackoffMs: 40_000 },
      { nextBackoffTicks: 4, elapsedMs: 285_000, expectedBackoffMs: 60_000 },
      { nextBackoffTicks: 10, elapsedMs: 285_000, expectedBackoffMs: 60_000 },
    ])(
      'schedules runAt anchored to Date.now() + $expectedBackoffMs ms for nextBackoffTicks=$nextBackoffTicks after $elapsedMs ms tick',
      async ({ nextBackoffTicks, elapsedMs, expectedBackoffMs }) => {
        jest.useFakeTimers();
        try {
          const now = new Date('2026-01-22T08:00:00.000Z');
          jest.setSystemTime(now);
          const startedAt = new Date(now.getTime() - elapsedMs);

          dispatcherService.run.mockResolvedValue({
            startedAt,
            nextWatermark: new Date('2026-01-22T07:30:00.000Z'),
            nextStuckTicks: 1,
            nextBackoffTicks,
            nextWindowShrinkLevel: 0,
            pipelineResult: createMockPipelineResult(),
          });

          const result = await runner.run({ taskInstance, signal });

          expect(result).toEqual({
            state: {
              eventWatermark: '2026-01-22T07:30:00.000Z',
              stuckTicks: 1,
              backoffTicks: nextBackoffTicks,
              windowShrinkLevel: 0,
            },
            runAt: new Date(now.getTime() + expectedBackoffMs),
          });
        } finally {
          jest.useRealTimers();
        }
      }
    );

    it('passes undefined eventWatermark when task state has no watermark (cold start)', async () => {
      dispatcherService.run.mockResolvedValue({
        startedAt: new Date('2026-01-22T07:45:00.000Z'),
        nextWatermark: new Date('2026-01-22T07:45:00.000Z'),
        nextStuckTicks: 0,
        nextBackoffTicks: 0,
        nextWindowShrinkLevel: 0,
        pipelineResult: createMockPipelineResult(),
      });

      // @ts-expect-error: not all fields are required for these tests
      const emptyStateInstance: ConcreteTaskInstance = {
        id: 'task-1',
        params: {},
        state: {},
        scheduledAt: new Date('2026-01-22T07:30:00.000Z'),
        startedAt: new Date('2026-01-22T07:30:00.000Z'),
      };

      await runner.run({ taskInstance: emptyStateInstance, signal });

      const [params] = dispatcherService.run.mock.calls[0];
      expect(params.eventWatermark).toBeUndefined();
      expect(params.stuckTicks).toBe(0);
      expect(params.backoffTicks).toBe(0);
    });

    it('catches unhandled dispatcherService errors, increments backoffTicks, schedules runAt, and surfaces taskRunError', async () => {
      jest.useFakeTimers();
      try {
        const now = new Date('2026-01-22T08:00:00.000Z');
        jest.setSystemTime(now);
        const esError = new Error('503 Service Unavailable');
        dispatcherService.run.mockRejectedValue(esError);

        const result = await runner.run({
          taskInstance: {
            ...taskInstance,
            state: {
              eventWatermark: '2026-01-22T07:30:00.000Z',
              stuckTicks: 2,
              backoffTicks: 2,
              windowShrinkLevel: 2,
              transientFailingSince: '2026-01-22T06:00:00.000Z',
              lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
            },
          },
          signal,
        });

        expect(result.state).toEqual({
          eventWatermark: '2026-01-22T07:30:00.000Z',
          stuckTicks: 2,
          backoffTicks: 3,
          windowShrinkLevel: 2,
          transientFailingSince: '2026-01-22T06:00:00.000Z',
          lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
        });
        expect(result.runAt).toEqual(new Date(now.getTime() + 40_000));
        expect(result.taskRunError).toBeInstanceOf(Error);
        expect(result.taskRunError?.message).toBe('503 Service Unavailable');
        expect(result.taskRunError && getErrorSource(result.taskRunError)).toBe(
          TaskErrorSource.FRAMEWORK
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('preserves user error source on taskRunError and rethrows unrecoverable errors', async () => {
      const userError = createTaskRunError(new Error('invalid query'), TaskErrorSource.USER);
      dispatcherService.run.mockRejectedValueOnce(userError);

      const userResult = await runner.run({ taskInstance, signal });
      expect(userResult.taskRunError && getErrorSource(userResult.taskRunError)).toBe(
        TaskErrorSource.USER
      );

      dispatcherService.run.mockImplementationOnce(() => {
        throwUnrecoverableError(new Error('unrecoverable'));
        return Promise.reject(new Error('unreachable'));
      });
      await expect(runner.run({ taskInstance, signal })).rejects.toThrow('unrecoverable');
    });

    it('sanitizes corrupt unvalidated state passed under allow_reading_invalid_state', async () => {
      dispatcherService.run.mockResolvedValue({
        startedAt: new Date('2026-01-22T07:45:00.000Z'),
        nextWatermark: new Date('2026-01-22T07:45:00.000Z'),
        nextStuckTicks: 0,
        nextBackoffTicks: 1,
        nextWindowShrinkLevel: 0,
        pipelineResult: createMockPipelineResult(),
      });

      await runner.run({
        taskInstance: {
          ...taskInstance,
          state: {
            eventWatermark: 'x'.repeat(80),
            stuckTicks: -5,
            backoffTicks: 'bad',
            windowShrinkLevel: Number.NaN,
            transientFailingSince: 12345,
            lastTransientHaltAt: 'x'.repeat(80),
          },
        },
        signal,
      });

      const [params] = dispatcherService.run.mock.calls[0];
      expect(params.eventWatermark).toBeUndefined();
      expect(params.stuckTicks).toBe(0);
      expect(params.backoffTicks).toBe(0);
      expect(params.windowShrinkLevel).toBe(0);
      expect(params.transientFailingSince).toBeUndefined();
      expect(params.lastTransientHaltAt).toBeUndefined();
    });
  });

  describe('when paused', () => {
    let pausedRunner: DispatcherTaskRunner;

    beforeEach(() => {
      pausedRunner = new DispatcherTaskRunner(
        dispatcherService,
        createDispatcherConfigService({ paused: true }),
        createLoggerService().loggerService
      );
    });

    it('skips the tick and holds watermark, stuckTicks, backoffTicks, and windowShrinkLevel without runAt', async () => {
      const result = await pausedRunner.run({
        taskInstance: {
          ...taskInstance,
          state: {
            eventWatermark: '2026-01-22T07:30:00.000Z',
            stuckTicks: 3,
            backoffTicks: 4,
            windowShrinkLevel: 1,
            transientFailingSince: '2026-01-22T06:00:00.000Z',
            lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
          },
        },
        signal,
      });

      expect(dispatcherService.run).not.toHaveBeenCalled();
      expect(result).toEqual({
        state: {
          eventWatermark: '2026-01-22T07:30:00.000Z',
          stuckTicks: 3,
          backoffTicks: 4,
          windowShrinkLevel: 1,
          transientFailingSince: '2026-01-22T06:00:00.000Z',
          lastTransientHaltAt: '2026-01-22T07:29:00.000Z',
        },
      });
      expect(result).not.toHaveProperty('runAt');
    });

    it('keeps an empty state empty (no watermark seeded while paused)', async () => {
      const result = await pausedRunner.run({
        taskInstance: { ...taskInstance, state: {} },
        signal,
      });

      expect(dispatcherService.run).not.toHaveBeenCalled();
      expect(result).toEqual({
        state: { eventWatermark: undefined, stuckTicks: 0, backoffTicks: 0, windowShrinkLevel: 0 },
      });
      expect(result).not.toHaveProperty('runAt');
    });

    it('sanitizes corrupt unvalidated state while paused', async () => {
      const result = await pausedRunner.run({
        taskInstance: {
          ...taskInstance,
          state: {
            eventWatermark: 'x'.repeat(80),
            stuckTicks: -3,
            backoffTicks: 'bad',
            windowShrinkLevel: -1,
          },
        },
        signal,
      });

      expect(result).toEqual({
        state: { eventWatermark: undefined, stuckTicks: 0, backoffTicks: 0, windowShrinkLevel: 0 },
      });
    });
  });
});
