/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export class WorkflowTaskManagerAbortError extends Error {
  constructor() {
    super('Workflow task aborted by Task Manager');
    this.name = 'WorkflowTaskManagerAbortError';
  }
}

export const isWorkflowTaskManagerAbortSignal = (signal: AbortSignal): boolean =>
  signal.reason instanceof WorkflowTaskManagerAbortError;

/** Throws the abort reason (defaulting to WorkflowTaskManagerAbortError) when a task signal is aborted. */
export const throwIfWorkflowTaskAborted = (signal?: AbortSignal): void => {
  if (!signal?.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : new WorkflowTaskManagerAbortError();
};

/** Waits for `ms` milliseconds unless `signal` aborts first. */
export const delayWithAbortSignal = (ms: number, signal?: AbortSignal): Promise<void> => {
  throwIfWorkflowTaskAborted(signal);
  if (!signal) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new WorkflowTaskManagerAbortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
};

export const createWorkflowTaskAbortController = (
  taskManagerAbortSignal: AbortSignal
): AbortController => {
  const workflowAbortController = new AbortController();

  const abortWorkflow = () => {
    if (!workflowAbortController.signal.aborted) {
      workflowAbortController.abort(new WorkflowTaskManagerAbortError());
    }
  };

  if (taskManagerAbortSignal.aborted) {
    abortWorkflow();
    return workflowAbortController;
  }

  taskManagerAbortSignal.addEventListener('abort', abortWorkflow, { once: true });
  return workflowAbortController;
};
