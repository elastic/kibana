/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTaskRunError,
  isUnrecoverableError,
  TaskErrorSource,
} from '@kbn/task-manager-plugin/server';
import type { RunContext, RunResult } from '@kbn/task-manager-plugin/server/task';
import { getErrorSource } from '@kbn/task-manager-plugin/server/task_running';
import { inject, injectable } from 'inversify';
import { isError } from 'lodash';
import { ConfigService } from '../services/config_service/config_service';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import { getTickBackoffMs } from './constants';
import { type DispatcherServiceContract } from './dispatcher';
import { sanitizeCounter, sanitizeWatermark } from './task_state';
import { DispatcherServiceInternalToken } from './tokens';
import type {
  DispatcherExecutionParams,
  DispatcherExecutionResult,
  DispatcherTaskState,
} from './types';

type TaskRunParams = Pick<RunContext, 'taskInstance' | 'signal'>;

const toOptionalDate = (value: string | undefined): Date | undefined =>
  value ? new Date(value) : undefined;

@injectable()
export class DispatcherTaskRunner {
  private readonly paused: boolean;
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(DispatcherServiceInternalToken)
    private readonly dispatcherService: DispatcherServiceContract,
    @inject(ConfigService) configService: ConfigService,
    @inject(LoggerServiceToken) logger: LoggerServiceContract
  ) {
    this.paused = configService.get('dispatcher.paused');
    this.logger = logger.forSubsystem('dispatcher');
  }

  public async run({ taskInstance, signal }: TaskRunParams): Promise<RunResult> {
    if (this.paused) {
      return this.skipPausedTick(taskInstance);
    }

    const sanitizedState = this.readSanitizedState(taskInstance);
    const params: DispatcherExecutionParams = {
      eventWatermark: toOptionalDate(sanitizedState.eventWatermark),
      stuckTicks: sanitizedState.stuckTicks,
      backoffTicks: sanitizedState.backoffTicks,
      windowShrinkLevel: sanitizedState.windowShrinkLevel,
      transientFailingSince: toOptionalDate(sanitizedState.transientFailingSince),
      lastTransientHaltAt: toOptionalDate(sanitizedState.lastTransientHaltAt),
      signal,
      taskId: taskInstance.id,
    };

    try {
      const result = await this.dispatcherService.run(params);
      return this.buildRunResult(result);
    } catch (err) {
      if (isUnrecoverableError(err)) {
        throw err;
      }
      const error = isError(err) ? err : new Error(String(err));
      const source =
        getErrorSource(error) === TaskErrorSource.USER
          ? TaskErrorSource.USER
          : TaskErrorSource.FRAMEWORK;
      const nextBackoffTicks = sanitizedState.backoffTicks + 1;
      const backoffMs = getTickBackoffMs(nextBackoffTicks);

      return {
        state: {
          eventWatermark: sanitizedState.eventWatermark,
          stuckTicks: sanitizedState.stuckTicks,
          backoffTicks: nextBackoffTicks,
          windowShrinkLevel: sanitizedState.windowShrinkLevel,
          transientFailingSince: sanitizedState.transientFailingSince,
          lastTransientHaltAt: sanitizedState.lastTransientHaltAt,
        },
        runAt: new Date(Date.now() + backoffMs),
        taskRunError: createTaskRunError(error, source),
      };
    }
  }

  private readSanitizedState(taskInstance: TaskRunParams['taskInstance']): {
    eventWatermark: string | undefined;
    stuckTicks: number;
    backoffTicks: number;
    windowShrinkLevel: number;
    transientFailingSince: string | undefined;
    lastTransientHaltAt: string | undefined;
  } {
    const state: DispatcherTaskState = taskInstance.state;
    return {
      eventWatermark: sanitizeWatermark(state.eventWatermark),
      stuckTicks: sanitizeCounter(state.stuckTicks),
      backoffTicks: sanitizeCounter(state.backoffTicks),
      windowShrinkLevel: sanitizeCounter(state.windowShrinkLevel),
      transientFailingSince: sanitizeWatermark(state.transientFailingSince),
      lastTransientHaltAt: sanitizeWatermark(state.lastTransientHaltAt),
    };
  }

  private skipPausedTick(taskInstance: TaskRunParams['taskInstance']): RunResult {
    this.logger.withLabels({ task_id: taskInstance.id }).debug({
      message: 'dispatcher paused by config; tick skipped and watermark held',
    });

    return {
      state: this.readSanitizedState(taskInstance),
    };
  }

  private buildRunResult(result: DispatcherExecutionResult): RunResult {
    const backoffMs = getTickBackoffMs(result.nextBackoffTicks);

    return {
      state: {
        eventWatermark: result.nextWatermark.toISOString(),
        stuckTicks: result.nextStuckTicks,
        backoffTicks: result.nextBackoffTicks,
        windowShrinkLevel: result.nextWindowShrinkLevel,
        transientFailingSince: result.nextTransientFailingSince?.toISOString(),
        lastTransientHaltAt: result.nextLastTransientHaltAt?.toISOString(),
      },
      // Anchor to Date.now() because a deadline-aborted tick has already elapsed getTickDeadlineMs past startedAt.
      ...(backoffMs > 0 ? { runAt: new Date(Date.now() + backoffMs) } : {}),
    };
  }
}
