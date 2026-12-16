/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';

/** The `error.type` persisted for a failed resume-task schedule. */
export const RESUME_TASK_SCHEDULING_ERROR = 'ResumeTaskSchedulingError';

/** Matches the `[0x28D520/AUTHENTICATION.API_KEY]` code UIAM puts in its error messages. */
const CAUSE_CODE_PATTERN = /\[(0x[0-9A-F]+\/[A-Z_.]+)\]/;

const getCauseCode = (causeMessage: string): string | undefined =>
  causeMessage.match(CAUSE_CODE_PATTERN)?.[1];

/**
 * Thrown when the `workflow:resume` task for a parked wait cannot be scheduled,
 * e.g. Task Manager fails to clone the task's UIAM API key because it was revoked.
 * Nothing can advance the execution afterwards, so step-level `on-failure`
 * handlers (retry, fallback, continue) must not recover from it: the execution
 * has to fail instead of staying WAITING without a continuation.
 *
 * When the cause message carries a UIAM error code it is persisted as `details.causeCode`,
 * so the failure reason is queryable without storing the message itself.
 */
export class ResumeTaskSchedulingError extends ExecutionError {
  constructor(cause: unknown) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause);
    const causeCode = getCauseCode(causeMessage);
    super({
      type: RESUME_TASK_SCHEDULING_ERROR,
      message: `Failed to schedule workflow resume task: ${causeMessage}`,
      ...(causeCode !== undefined ? { details: { causeCode } } : {}),
    });
    this.name = RESUME_TASK_SCHEDULING_ERROR;
    Object.defineProperty(this, 'cause', {
      value: cause,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
}

export const isResumeTaskSchedulingError = (error: unknown): error is ResumeTaskSchedulingError =>
  error instanceof ResumeTaskSchedulingError;
