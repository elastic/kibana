/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflow, EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, WorkflowRepository } from '@kbn/workflows';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowRunFixture } from '../workflow_run_fixture';

const PARENT_EXECUTION_ID = 'fake_workflow_execution_id';
const CHILD_EXECUTION_ID = 'child-exec-1';
const SCHEDULING_ERROR_MESSAGE =
  'Failed to create UIAM API key for task type: workflow:resume: [0x3196F8/VALIDATION.REQUEST] Bad request';

// A sync child inside retry and fallback, under a workflow-level timeout, the shape of a batch
// that hands its work to a child workflow.
const PARENT_YAML = `
settings:
  timeout: 2h
steps:
  - name: classify
    type: workflow.execute
    on-failure:
      retry:
        max-attempts: 2
        delay: 30s
      fallback:
        - name: recordFailure
          type: ${FakeConnectors.slack1.actionTypeId}
          connector-id: ${FakeConnectors.slack1.name}
          with:
            message: 'Classification failed'
    with:
      workflow-id: child-workflow

  - name: finalStep
    type: ${FakeConnectors.slack2.actionTypeId}
    connector-id: ${FakeConnectors.slack2.name}
    with:
      message: 'Final message!'
`;

describe('sync parent whose wake task cannot be armed', () => {
  let fixture: WorkflowRunFixture;

  const parent = () =>
    fixture.workflowExecutionRepositoryMock.workflowExecutions.get(PARENT_EXECUTION_ID);
  const stepExecutions = () =>
    Array.from(fixture.stepExecutionRepositoryMock.stepExecutions.values());
  const stepExecutionsOf = (stepId: string) =>
    stepExecutions().filter((stepExecution) => stepExecution.stepId === stepId);

  beforeEach(() => {
    fixture = new WorkflowRunFixture();

    jest.spyOn(WorkflowRepository.prototype, 'getWorkflow').mockResolvedValue({
      id: 'child-workflow',
      enabled: true,
      valid: true,
      definition: { steps: [] },
    } as unknown as EsWorkflow);

    jest
      .mocked(fixture.workflowsExecutionEngineMock.executeWorkflow)
      .mockImplementation(async () => {
        fixture.workflowExecutionRepositoryMock.workflowExecutions.set(CHILD_EXECUTION_ID, {
          id: CHILD_EXECUTION_ID,
          workflowId: 'child-workflow',
          spaceId: fixture.spaceId,
          status: ExecutionStatus.RUNNING,
          stepExecutionIds: [],
          context: {
            parentWorkflowInvocation: 'sync',
            parentWorkflowExecutionId: PARENT_EXECUTION_ID,
          },
        } as unknown as EsWorkflowExecution);
        return { workflowExecutionId: CHILD_EXECUTION_ID };
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('when Task Manager refuses every wake task the parent needs', () => {
    beforeEach(async () => {
      fixture.taskManagerMock.ensureScheduled = jest
        .fn()
        .mockRejectedValue(new Error(SCHEDULING_ERROR_MESSAGE));
      fixture.taskManagerMock.schedule.mockRejectedValue(new Error(SCHEDULING_ERROR_MESSAGE));

      await fixture.runWorkflow({ workflowYaml: PARENT_YAML });
    });

    // Nothing could ever wake a parent parked without a wake task, and its concurrency slot
    // would be held until someone cancels it.
    it('fails the parent instead of leaving it in waiting_for_child', () => {
      expect(parent()?.status).toBe(ExecutionStatus.FAILED);
      expect(parent()?.finishedAt).toBeDefined();
      expect(parent()?.error).toEqual(
        expect.objectContaining({
          message: `Failed to schedule workflow resume task: ${SCHEDULING_ERROR_MESSAGE}`,
        })
      );
    });

    it('does not let the step retry or fallback recover a parent that cannot be woken', () => {
      expect(stepExecutionsOf('recordFailure')).toHaveLength(0);
      expect(stepExecutionsOf('finalStep')).toHaveLength(0);
    });

    it('does not leave any step execution non-terminal', () => {
      const nonTerminalSteps = stepExecutions().filter(
        ({ status }) => status !== ExecutionStatus.FAILED && status !== ExecutionStatus.COMPLETED
      );
      expect(nonTerminalSteps).toEqual([]);
    });
  });

  // The wake task alone lets the finished child resume the parent, so losing only the timeout
  // task must not fail a parent that can still be woken.
  describe('when only the workflow timeout task is refused', () => {
    beforeEach(async () => {
      fixture.taskManagerMock.ensureScheduled = jest.fn().mockResolvedValue({});
      fixture.taskManagerMock.schedule.mockRejectedValue(new Error(SCHEDULING_ERROR_MESSAGE));

      await fixture.runWorkflow({ workflowYaml: PARENT_YAML });
    });

    it('parks the parent waiting for its child', () => {
      expect(parent()?.status).toBe(ExecutionStatus.WAITING_FOR_CHILD);
      expect(parent()?.error).toBeUndefined();
    });

    it('arms the wake task for the parent', () => {
      expect(fixture.taskManagerMock.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: `workflow-wake-${PARENT_EXECUTION_ID}`,
          params: expect.objectContaining({ workflowRunId: PARENT_EXECUTION_ID }),
        }),
        expect.anything()
      );
    });
  });
});
