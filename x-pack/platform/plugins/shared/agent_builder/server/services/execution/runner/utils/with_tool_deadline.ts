/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Thrown by `withToolDeadline` when the tool call outlives its time limit. */
export class ToolTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Tool call exceeded its ${timeoutMs}ms time limit`);
    this.name = 'ToolTimeoutError';
  }
}

export const isToolTimeoutError = (error: unknown): error is ToolTimeoutError =>
  error instanceof ToolTimeoutError;

/**
 * Runs `execute` and rejects with a `ToolTimeoutError` if it has not settled within
 * `timeoutMs`. Runs it as is when no timeout is set. The underlying work is not cancelled.
 */
export const withToolDeadline = async <T>(
  execute: () => T | Promise<T>,
  timeoutMs: number | undefined
): Promise<T> => {
  if (timeoutMs === undefined) {
    return execute();
  }
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolTimeoutError(timeoutMs)), timeoutMs);
  });
  try {
    return await Promise.race([execute(), deadline]);
  } finally {
    clearTimeout(timer);
  }
};
