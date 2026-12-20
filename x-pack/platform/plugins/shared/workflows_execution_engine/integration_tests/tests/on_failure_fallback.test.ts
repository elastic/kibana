/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowRunFixture } from '../workflow_run_fixture';

describe('workflow with fallback on failure', () => {
  let workflowRunFixture: WorkflowRunFixture;

  beforeEach(async () => {
    workflowRunFixture = new WorkflowRunFixture();
  });

  it('renders the workflow fallback error for a step inside a loop and a branch', async () => {
    await workflowRunFixture.runWorkflow({
      workflowYaml: `
settings:
  on-failure:
    fallback:
      - name: capture
        type: data.set
        with:
          message: '{{ error.message }}'
          type: '{{ error.type }}'
steps:
  - name: loop
    type: while
    condition: '\${{ while.iteration < 2 }}'
    max-iterations: 2
    steps:
      - name: branch
        type: if
        condition: '\${{ true }}'
        steps:
          - name: send
            type: ${FakeConnectors.constantlyFailing.actionTypeId}
            connector-id: ${FakeConnectors.constantlyFailing.name}
            with:
              message: 'Hi there!'
`,
    });

    const capture = Array.from(
      workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
    ).find((step) => step.stepType === 'data.set');
    expect(capture?.input).toEqual({
      type: 'Error',
      message: 'Error: Constantly failing connector',
    });
  });

  describe.each(['step level', 'workflow level'])('fallback is on %s', (testCase) => {
    let buildYamlFn: () => string;

    beforeAll(() => {
      if (testCase === 'step level') {
        buildYamlFn = () => {
          return `
steps:
  - name: constantlyFailingStep
    type: ${FakeConnectors.constantlyFailing.actionTypeId}
    connector-id: ${FakeConnectors.constantlyFailing.name}
    on-failure:
      fallback:
        - name: fallbackStep
          type: ${FakeConnectors.slack1.actionTypeId}
          connector-id: ${FakeConnectors.slack1.name}
          with:
            message: '{{ error.type }} - {{ error.message }}'
    with:
      message: 'Hi there! Are you alive?'

  - name: finalStep
    type: ${FakeConnectors.slack2.actionTypeId}
    connector-id: ${FakeConnectors.slack2.name}
    with:
      message: 'Final message!'
`;
        };
      } else if (testCase === 'workflow level') {
        buildYamlFn = () => {
          return `
settings:
  on-failure:
    fallback:
      - name: fallbackStep
        type: ${FakeConnectors.slack1.actionTypeId}
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: '{{ error.type }} - {{ error.message }}'
steps:
  - name: constantlyFailingStep
    type: ${FakeConnectors.constantlyFailing.actionTypeId}
    connector-id: ${FakeConnectors.constantlyFailing.name}
    with:
      message: 'Hi there! Are you alive?'

  - name: finalStep
    type: ${FakeConnectors.slack2.actionTypeId}
    connector-id: ${FakeConnectors.slack2.name}
    with:
      message: 'Final message!'
`;
        };
      }
    });

    describe('when fallback is configured', () => {
      beforeEach(async () => {
        jest.clearAllMocks();
        await workflowRunFixture.runWorkflow({
          workflowYaml: buildYamlFn(),
        });
      });

      it('should fail the workflow despite fallback step execution', async () => {
        const workflowExecutionDoc =
          workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
            'fake_workflow_execution_id'
          );
        expect(workflowExecutionDoc?.status).toBe(ExecutionStatus.FAILED);
        expect(workflowExecutionDoc?.error).toEqual({
          message: 'Error: Constantly failing connector',
          type: 'Error',
        });
        expect(workflowExecutionDoc?.scopeStack).toEqual([]);
      });

      it('should execute constantlyFailingStep once and record its failure', async () => {
        const failingStepExecutions = Array.from(
          workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
        ).filter(
          (se) =>
            se.stepId === 'constantlyFailingStep' &&
            se.stepType === FakeConnectors.constantlyFailing.actionTypeId
        );
        expect(failingStepExecutions.length).toBe(1);
        expect(failingStepExecutions[0].status).toBe(ExecutionStatus.FAILED);
        expect(failingStepExecutions[0].error).toEqual({
          message: 'Error: Constantly failing connector',
          type: 'Error',
        });
      });

      it('should set workflow error to the failing step error (regression guard)', async () => {
        const workflowExecutionDoc =
          workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
            'fake_workflow_execution_id'
          );
        const failingStepExecutions = Array.from(
          workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
        ).filter(
          (se) =>
            se.stepId === 'constantlyFailingStep' &&
            se.stepType === FakeConnectors.constantlyFailing.actionTypeId
        );
        expect(failingStepExecutions.length).toBe(1);
        expect(workflowExecutionDoc?.error).toEqual(failingStepExecutions[0].error);
      });

      it('should execute fallback step once after step failure', async () => {
        const fallbackStepExecutions = Array.from(
          workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
        ).filter((se) => se.stepType === 'fallback');
        expect(fallbackStepExecutions.length).toBe(1);
      });

      it('renders the caught error in the fallback connector input', () => {
        const fallback = Array.from(
          workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
        ).find((step) => step.stepId.endsWith('fallbackStep'));
        expect(fallback?.input).toEqual({ message: 'Error - Error: Constantly failing connector' });
      });

      it('should not execute finalStep after failing step', async () => {
        const finalStepExecutions = Array.from(
          workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
        ).filter((se) => se.stepId === 'finalStep');
        expect(finalStepExecutions.length).toBe(0);
      });
    });
  });
});
