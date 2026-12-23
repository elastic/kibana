/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowRunFixture } from '../workflow_run_fixture';

const CONSOLE_WORKFLOW = `
name: chain-seam
enabled: false
triggers:
  - type: manual
steps:
  - name: log
    type: console
    with:
      message: hello
`;

describe('WorkflowRunFixture chain-run seam', () => {
  it('writes step IO to its own store when another fixture was constructed later', async () => {
    const fixture = new WorkflowRunFixture();
    // `createStart` returns one shared mock, so this rebinds its IO client.
    new WorkflowRunFixture();

    await fixture.runExecution({ executionId: 'exec-a', workflowYaml: CONSOLE_WORKFLOW });

    expect(fixture.getExecution('exec-a')?.status).toBe(ExecutionStatus.COMPLETED);
    const [logStep] = [...fixture.stepExecutionRepositoryMock.stepExecutions.values()].filter(
      ({ stepId }) => stepId === 'log'
    );
    expect(logStep?.output).toBe('hello');
  });
});
