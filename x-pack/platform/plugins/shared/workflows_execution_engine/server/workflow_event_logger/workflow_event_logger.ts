/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { merge } from 'lodash';
import type { Logger } from '@kbn/core/server';
import { ExecutionError } from '@kbn/workflows/server';
import type {
  IWorkflowEventLogger,
  WorkflowEventLoggerContext,
  WorkflowEventLoggerOptions,
} from './types';
import type { WorkflowEventQueue } from './workflow_event_queue';
import type { WorkflowLogEvent } from '../repositories/logs_repository';
import { SecretScrubbingError } from '../secrets/secret_scrubber';
import type { SecretScrubber } from '../secrets/secret_scrubber';

type EventError = NonNullable<WorkflowLogEvent['error']>;
type EventLabels = NonNullable<WorkflowLogEvent['labels']>;

const scrubEventError = ({
  error: { type, message, stack_trace: stackTrace, details, ...rest },
  scrubber: { scrubText, scrubRecord },
}: {
  error: EventError;
  scrubber: SecretScrubber;
}): EventError => ({
  ...rest,
  type: type === undefined ? undefined : scrubText(type),
  message: message === undefined ? undefined : scrubText(message),
  stack_trace: stackTrace === undefined ? undefined : scrubText(stackTrace),
  ...(details ? { details: scrubRecord(details) } : {}),
});

const scrubLabelValue = ({
  value,
  scrubText,
}: {
  value: EventLabels[string];
  scrubText: SecretScrubber['scrubText'];
}): EventLabels[string] => {
  if (typeof value === 'string') {
    return scrubText(value);
  }
  if (typeof value === 'number') {
    const text = String(value);
    const scrubbed = scrubText(text);
    return scrubbed === text ? value : scrubbed;
  }
  return value;
};

const scrubLabels = ({
  labels,
  scrubber: { scrubText },
}: {
  labels: EventLabels;
  scrubber: SecretScrubber;
}): EventLabels =>
  Object.fromEntries(
    Object.entries(labels).map(([key, value]) => [
      scrubText(key),
      scrubLabelValue({ value, scrubText }),
    ])
  );

/** Scrubs every field of an event that holds free text. */
const scrubEvent = ({
  event,
  scrubber,
}: {
  event: WorkflowLogEvent;
  scrubber: SecretScrubber;
}): WorkflowLogEvent => {
  const { message, error, labels, tags } = event;
  return {
    ...event,
    message: scrubber.scrubText(message),
    ...(error ? { error: scrubEventError({ error, scrubber }) } : {}),
    ...(labels ? { labels: scrubLabels({ labels, scrubber }) } : {}),
    ...(tags ? { tags: tags.map((tag) => scrubber.scrubText(tag)) } : {}),
  };
};

export class WorkflowEventLogger implements IWorkflowEventLogger {
  private timings: Map<string, Date> = new Map();

  constructor(
    private logger: Logger,
    private eventQueue: WorkflowEventQueue,
    private context: WorkflowEventLoggerContext = {},
    private options: WorkflowEventLoggerOptions = {}
  ) {}

  public setSecretScrubber(secretScrubber?: SecretScrubber): void {
    this.options.secretScrubber = secretScrubber;
  }

  public logEvent(eventProperties: Partial<WorkflowLogEvent>): void {
    const event: WorkflowLogEvent = this.createBaseEvent();

    // Merge context, default properties, and provided properties
    merge(event, eventProperties);

    const safeEvent = this.scrubSecrets(event);
    if (!safeEvent) {
      return;
    }

    // Log to console if enabled
    if (this.options.enableConsoleLogging) {
      this.logToConsole(safeEvent);
    }

    this.eventQueue.push(safeEvent);
  }

  /**
   * The event without the secret values of the run. An event that cannot be checked is dropped,
   * and logging never throws because of it.
   */
  private scrubSecrets(event: WorkflowLogEvent): WorkflowLogEvent | undefined {
    const scrubber = this.options.secretScrubber;
    if (!scrubber) {
      return event;
    }
    try {
      return scrubEvent({ event, scrubber });
    } catch (error) {
      if (error instanceof SecretScrubbingError) {
        this.logger.warn('A workflow log event was dropped because it could not be checked.');
      } else {
        // Only the name: the message of an unexpected error may repeat a part of the event.
        const name = error instanceof Error ? error.name : typeof error;
        this.logger.error(
          `A workflow log event was dropped because checking it failed unexpectedly (${name}).`
        );
      }
      return undefined;
    }
  }

  public logInfo(message: string, additionalData: Partial<WorkflowLogEvent> = {}): void {
    this.logEvent({
      message,
      level: 'info',
      event: {
        action: 'log',
        category: ['workflow'],
        type: ['info'],
        provider: 'workflow-engine',
        ...additionalData.event,
      },
      ...additionalData,
    });
  }

  public logError(
    message: string,
    error?: Error,
    additionalData: Partial<WorkflowLogEvent> = {}
  ): void {
    const errorData: Partial<WorkflowLogEvent> = {};

    if (error) {
      errorData.error = ExecutionError.fromError(error).toSerializableObject();
    }

    this.logEvent({
      message,
      level: 'error',
      event: {
        action: 'error',
        category: ['workflow'],
        type: ['error'],
        provider: 'workflow-engine',
        outcome: 'failure',
        ...additionalData.event,
      },
      ...errorData,
      ...additionalData,
    });
  }

  public logWarn(message: string, additionalData: Partial<WorkflowLogEvent> = {}): void {
    this.logEvent({
      message,
      level: 'warn',
      event: {
        action: 'warning',
        category: ['workflow'],
        type: ['info'],
        provider: 'workflow-engine',
        ...additionalData.event,
      },
      ...additionalData,
    });
  }

  public logDebug(message: string, additionalData: Partial<WorkflowLogEvent> = {}): void {
    this.logEvent({
      message,
      level: 'debug',
      event: {
        action: 'debug',
        category: ['workflow'],
        type: ['info'],
        provider: 'workflow-engine',
        ...additionalData.event,
      },
      ...additionalData,
    });
  }

  public startTiming(event: WorkflowLogEvent): void {
    const timingKey = this.getTimingKey(event);
    this.timings.set(timingKey, new Date());

    // Log start event
    this.logEvent({
      ...event,
      event: {
        ...event.event,
        action: event.event?.action ? `${event.event.action}-start` : 'timing-start',
        start: new Date().toISOString(),
      },
    });
  }

  public stopTiming(event: WorkflowLogEvent): void {
    const timingKey = this.getTimingKey(event);
    const startTime = this.timings.get(timingKey);

    if (startTime) {
      const endTime = new Date();
      const duration = endTime.getTime() - startTime.getTime();

      this.logEvent({
        ...event,
        event: {
          ...event.event,
          action: event.event?.action ? `${event.event.action}-complete` : 'timing-complete',
          start: startTime.toISOString(),
          end: endTime.toISOString(),
          duration,
          outcome: event.event?.outcome || 'success',
        },
      });

      this.timings.delete(timingKey);
    }
  }

  public createStepLogger(
    stepExecutionId: string,
    stepId: string,
    stepName?: string,
    stepType?: string
  ): IWorkflowEventLogger {
    return new WorkflowEventLogger(
      this.logger,
      this.eventQueue,
      {
        ...this.context,
        stepExecutionId,
        stepId,
        stepName,
        stepType,
      },
      this.options
    );
  }

  private createBaseEvent(): WorkflowLogEvent {
    return {
      '@timestamp': new Date().toISOString(),
      message: '',
      spaceId: this.context.spaceId,
      workflow: {
        id: this.context.workflowId,
        name: this.context.workflowName,
        execution_id: this.context.executionId,
        step_id: this.context.stepId,
        step_execution_id: this.context.stepExecutionId,
        step_name: this.context.stepName,
        step_type: this.context.stepType,
      },
      event: {
        provider: 'workflow-engine',
      },
      tags: ['workflow'],
    };
  }

  private logToConsole(event: WorkflowLogEvent): void {
    const message = event.message || '';

    // Format workflow context metadata
    const meta: Record<string, unknown> = {
      workflow: {
        name: event.workflow?.name,
        execution_id: event.workflow?.execution_id,
        step_name: event.workflow?.step_name,
        step_type: event.workflow?.step_type,
      },
      event: event.event,
      tags: event.tags,
    };

    // Add error details if present
    if (event.error) {
      meta.error = event.error;
    }

    // Use Kibana's structured logger with appropriate level
    switch (event.level) {
      case 'error':
        this.logger.error(`🔄 WORKFLOW: ${message}`, meta);
        break;
      case 'warn':
        this.logger.warn(`🔄 WORKFLOW: ${message}`, meta);
        break;
      case 'debug':
        this.logger.debug(`🔄 WORKFLOW: ${message}`, meta);
        break;
      case 'trace':
        this.logger.trace(`🔄 WORKFLOW: ${message}`, meta);
        break;
      default:
        this.logger.info(`🔄 WORKFLOW: ${message}`, meta);
    }
  }

  private getTimingKey(event: WorkflowLogEvent): string {
    return `${this.context.executionId || 'unknown'}-${event.event?.action || 'unknown'}-${
      this.context.stepId || 'workflow'
    }`;
  }
}
