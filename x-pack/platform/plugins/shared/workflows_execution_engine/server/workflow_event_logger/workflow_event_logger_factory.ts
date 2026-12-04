/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { IWorkflowEventLogger, WorkflowEventLoggerContext } from './types';
import { WorkflowEventLogger } from './workflow_event_logger';
import type { WorkflowEventQueue } from './workflow_event_queue';
import type { SecretScrubber } from '../secrets/secret_scrubber';

/** Builds loggers that enqueue on one execution's event queue. */
export class WorkflowEventLoggerFactory {
  constructor(
    private readonly logger: Logger,
    private readonly eventQueue: WorkflowEventQueue,
    private readonly enableConsoleLogging: boolean = false,
    private readonly secretScrubber?: SecretScrubber
  ) {}

  public createLogger(context: WorkflowEventLoggerContext): IWorkflowEventLogger {
    return new WorkflowEventLogger(this.logger, this.eventQueue, context, {
      enableConsoleLogging: this.enableConsoleLogging,
      secretScrubber: this.secretScrubber,
    });
  }

  public createWorkflowLogger(workflowId: string, workflowName?: string): IWorkflowEventLogger {
    return this.createLogger({
      workflowId,
      workflowName,
    });
  }

  public createExecutionLogger(
    workflowId: string,
    executionId: string,
    workflowName?: string
  ): IWorkflowEventLogger {
    return this.createLogger({
      workflowId,
      workflowName,
      executionId,
    });
  }

  public createStepLogger(
    workflowId: string,
    executionId: string,
    stepId: string,
    stepName?: string,
    stepType?: string,
    workflowName?: string
  ): IWorkflowEventLogger {
    return this.createLogger({
      workflowId,
      workflowName,
      executionId,
      stepId,
      stepName,
      stepType,
    });
  }
}
