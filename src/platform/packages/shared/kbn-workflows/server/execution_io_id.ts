/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type ExecutionIoType = 'input' | 'output' | 'variable';

/** Scope token for bindings outside a parallel branch. */
export const MAIN_VARIABLE_SCOPE = 'main' as const;

/** Stable IO document id for a step or workflow execution side. */
export function executionIoId(type: ExecutionIoType, executionId: string): string {
  return `${type}:${executionId}`;
}

/**
 * Opaque storage id used as `executionId` for variable IO docs.
 * Encodes run + scope + name so `executionIoId('variable', …)` is pure and stable.
 */
export function buildVariableStorageId({
  workflowExecutionId,
  scope,
  name,
}: {
  workflowExecutionId: string;
  scope: string;
  name: string;
}): string {
  return `${workflowExecutionId}:${encodeURIComponent(scope)}:${encodeURIComponent(name)}`;
}

/** Full document id for a `data.set` variable binding. */
export function variableExecutionIoId(params: {
  workflowExecutionId: string;
  scope: string;
  name: string;
}): string {
  return executionIoId('variable', buildVariableStorageId(params));
}

/** Splits a variable storage id from {@link buildVariableStorageId}. */
export function parseVariableStorageId(
  storageId: string
): { workflowExecutionId: string; scope: string; name: string } | undefined {
  const first = storageId.indexOf(':');
  if (first <= 0) {
    return undefined;
  }
  const second = storageId.indexOf(':', first + 1);
  if (second < 0 || second === storageId.length - 1) {
    return undefined;
  }
  const workflowExecutionId = storageId.slice(0, first);
  const scope = decodeURIComponent(storageId.slice(first + 1, second));
  const name = decodeURIComponent(storageId.slice(second + 1));
  if (!workflowExecutionId || scope.length === 0 || name.length === 0) {
    return undefined;
  }
  return { workflowExecutionId, scope, name };
}

/** Splits an IO document id into its type and storage / execution id. */
export function parseExecutionIoId(
  id: string
): { type: ExecutionIoType; executionId: string } | undefined {
  if (id.startsWith('input:')) {
    const executionId = id.slice('input:'.length);
    return executionId.length > 0 ? { type: 'input', executionId } : undefined;
  }
  if (id.startsWith('output:')) {
    const executionId = id.slice('output:'.length);
    return executionId.length > 0 ? { type: 'output', executionId } : undefined;
  }
  if (id.startsWith('variable:')) {
    const executionId = id.slice('variable:'.length);
    return executionId.length > 0 ? { type: 'variable', executionId } : undefined;
  }
  return undefined;
}
