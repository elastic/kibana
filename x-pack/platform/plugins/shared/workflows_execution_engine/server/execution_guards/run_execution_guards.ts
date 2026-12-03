/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ExecutionGuard, GuardResult, LoopIterationContext, RunStartContext } from './types';

/** How long a single guard call may take before the engine gives up on it and lets the run proceed. */
export const EXECUTION_GUARD_TIMEOUT_MS = 2000;

/** A guard refused: the run must not start (or the loop must stop). */
export interface GuardRefusal {
  guardId: string;
  reason: string;
}

const callWithTimeout = async (
  call: () => Promise<GuardResult>,
  timeoutMs: number
): Promise<GuardResult> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
};

const runGuards = async <TContext>({
  guards,
  getHandler,
  context,
  hookName,
  subject,
  logger,
  timeoutMs,
}: {
  guards: ExecutionGuard[];
  getHandler: (guard: ExecutionGuard) => ((context: TContext) => Promise<GuardResult>) | undefined;
  context: TContext;
  hookName: string;
  subject: string;
  logger: Logger;
  timeoutMs: number;
}): Promise<GuardRefusal | undefined> => {
  for (const guard of guards) {
    const handler = getHandler(guard);
    if (handler) {
      try {
        const result = await callWithTimeout(() => handler.call(guard, context), timeoutMs);
        if (result && result.allow === false) {
          return { guardId: guard.id, reason: result.reason };
        }
      } catch (error) {
        // Fail open: an unavailable guard must not block automation.
        logger.error(
          `Execution guard "${guard.id}" failed in ${hookName} for ${subject}; the run proceeds: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
  }
  return undefined;
};

/**
 * Calls `onRunStart` on each guard until one refuses. Returns the refusal, or undefined when the
 * run is admitted. A guard that throws or times out is logged and treated as allowing.
 */
export const runRunStartGuards = async ({
  guards,
  context,
  logger,
  timeoutMs = EXECUTION_GUARD_TIMEOUT_MS,
}: {
  guards: ExecutionGuard[];
  context: RunStartContext;
  logger: Logger;
  timeoutMs?: number;
}): Promise<GuardRefusal | undefined> => {
  if (guards.length === 0) {
    return undefined;
  }
  return runGuards({
    guards,
    getHandler: (guard) => guard.onRunStart,
    context,
    hookName: 'onRunStart',
    subject: `workflow ${context.workflowId}`,
    logger,
    timeoutMs,
  });
};

/**
 * Calls `onLoopIteration` on each guard until one stops the loop. Returns the refusal, or
 * undefined when the loop may continue. A guard that throws or times out is logged and treated as allowing.
 */
export const runLoopIterationGuards = async ({
  guards,
  context,
  logger,
  timeoutMs = EXECUTION_GUARD_TIMEOUT_MS,
}: {
  guards: ExecutionGuard[];
  context: LoopIterationContext;
  logger: Logger;
  timeoutMs?: number;
}): Promise<GuardRefusal | undefined> => {
  if (guards.length === 0) {
    return undefined;
  }
  return runGuards({
    guards,
    getHandler: (guard) => guard.onLoopIteration,
    context,
    hookName: 'onLoopIteration',
    subject: `workflow ${context.workflowId}, execution ${context.executionId}, step ${context.stepId}`,
    logger,
    timeoutMs,
  });
};
