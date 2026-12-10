/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { WorkflowContext } from '@kbn/workflows';
import { getWorkflowCaller } from './get_workflow_caller';

const request = httpServerMock.createKibanaRequest();

const runContext = (overrides: Partial<WorkflowContext> = {}) =>
  ({
    workflow: { id: 'system-resolve-proposal' },
    execution: { id: 'resolve-exec', triggeredBy: 'manual' },
    inputs: {},
    ...overrides,
  }) as unknown as WorkflowContext;

describe('getWorkflowCaller', () => {
  it('names the execution that started the run as its child, from the run context', () => {
    const caller = getWorkflowCaller(
      runContext({ parent: { workflowId: 'system-create-proposal', executionId: 'gate-exec' } }),
      request
    );

    expect(caller).toMatchObject({
      workflowId: 'system-resolve-proposal',
      executionId: 'resolve-exec',
      parentExecutionId: 'gate-exec',
    });
  });

  it('names no parent for a run nothing started', () => {
    expect(getWorkflowCaller(runContext(), request).parentExecutionId).toBeUndefined();
  });

  it('does not take a parent from the inputs, which a caller of the run can set', () => {
    const caller = getWorkflowCaller(
      runContext({
        inputs: { parentExecutionId: 'gate-exec', parent: { executionId: 'gate-exec' } },
      }),
      request
    );

    expect(caller.parentExecutionId).toBeUndefined();
  });
});
