/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunContext, RunResult } from '@kbn/task-manager-plugin/server/task';
import { inject, injectable } from 'inversify';
import { ConfigService } from '../services/config_service/config_service';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import { getTickBackoffMs } from './constants';
import { type DispatcherServiceContract } from './dispatcher';
import { DispatcherServiceInternalToken } from './tokens';
import type {
  DispatcherExecutionParams,
  DispatcherExecutionResult,
  DispatcherTaskState,
} from './types';

type TaskRunParams = Pick<RunContext, 'taskInstance' | 'signal'>;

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

    const params = this.createDispatcherParams(taskInstance, signal);

    const result = await this.dispatcherService.run(params);

    return this.buildRunResult(result);
  }

  private skipPausedTick(taskInstance: TaskRunParams['taskInstance']): RunResult {
    const state: DispatcherTaskState = taskInstance.state;
    this.logger.withLabels({ task_id: taskInstance.id }).debug({
      message: 'dispatcher paused by config; tick skipped and watermark held',
    });

    return {
      state: {
        eventWatermark: state.eventWatermark,
        stuckTicks: state.stuckTicks ?? 0,
        backoffTicks: state.backoffTicks ?? 0,
      },
    };
  }

  private createDispatcherParams(
    taskInstance: TaskRunParams['taskInstance'],
    signal: AbortSignal
  ): DispatcherExecutionParams {
    const state: DispatcherTaskState = taskInstance.state;

    return {
      eventWatermark: state.eventWatermark ? new Date(state.eventWatermark) : undefined,
      stuckTicks: state.stuckTicks ?? 0,
      backoffTicks: state.backoffTicks ?? 0,
      signal,
      taskId: taskInstance.id,
    };
  }

  private buildRunResult(result: DispatcherExecutionResult): RunResult {
    const backoffMs = getTickBackoffMs(result.nextBackoffTicks);

    return {
      state: {
        eventWatermark: result.nextWatermark.toISOString(),
        stuckTicks: result.nextStuckTicks,
        backoffTicks: result.nextBackoffTicks,
      },
      // Anchor to Date.now() because a deadline-aborted tick has already elapsed getTickDeadlineMs past startedAt.
      ...(backoffMs > 0 ? { runAt: new Date(Date.now() + backoffMs) } : {}),
    };
  }
}
