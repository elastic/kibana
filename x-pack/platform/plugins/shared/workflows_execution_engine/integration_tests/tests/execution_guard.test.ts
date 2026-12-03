/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflow, EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, WorkflowRepository } from '@kbn/workflows';
import type { ExecutionGuard, LoopIterationContext } from '../../server/execution_guards/types';
import type { ContextDependencies } from '../../server/workflow_context_manager/types';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowRunFixture } from '../workflow_run_fixture';

const REASON = 'Usage limit reached';
const EXECUTION_ID = 'fake_workflow_execution_id';

describe('execution guard through the run loop', () => {
  let fixture: WorkflowRunFixture;

  const execution = () =>
    fixture.workflowExecutionRepositoryMock.workflowExecutions.get(EXECUTION_ID);
  const stepsById = (stepId: string) =>
    Array.from(fixture.stepExecutionRepositoryMock.stepExecutions.values()).filter(
      (se) => se.stepId === stepId
    );

  const setGuards = (guards: ExecutionGuard[]) => {
    (fixture.dependencies as ContextDependencies).getExecutionGuards = () => guards;
  };

  const registerStopAt = (loopType: 'foreach' | 'while', boundary: number) => {
    const calls: LoopIterationContext[] = [];
    const guard: ExecutionGuard = {
      id: 'test-guard',
      onLoopIteration: async (ctx) => {
        calls.push(ctx);
        return ctx.loopType === loopType && ctx.iteration === boundary
          ? { allow: false, reason: REASON }
          : { allow: true };
      },
    };
    setGuards([guard]);
    return calls;
  };

  const expectCancelledBySystem = () => {
    expect(execution()).toEqual(
      expect.objectContaining({
        status: ExecutionStatus.CANCELLED,
        cancelRequested: true,
        cancellationReason: REASON,
        cancelledBy: 'system',
      })
    );
    expect(execution()?.error).toBeUndefined();
    expect(fixture.workflowsExecutionEngineMock.triggerEvents.emitEvent).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    fixture = new WorkflowRunFixture();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('cancels a 10-item foreach stopped at boundary 3 after exactly 3 iteration bodies', async () => {
    const calls = registerStopAt('foreach', 3);
    const items = JSON.stringify(Array.from({ length: 10 }, (_, i) => `item-${i}`));

    await fixture.runWorkflow({
      workflowYaml: `
steps:
  - name: loop
    type: foreach
    foreach: '${items}'
    steps:
      - name: body
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: 'item {{foreach.item}}'
  - name: after
    type: slack
    connector-id: ${FakeConnectors.slack1.name}
    with:
      message: after
`,
    });

    expectCancelledBySystem();
    expect(stepsById('body')).toHaveLength(3);
    expect(stepsById('after')).toHaveLength(0);
    expect(stepsById('loop')[0].status).toBe(ExecutionStatus.CANCELLED);
    expect(calls.map((c) => c.iteration)).toEqual([1, 2, 3]);
    expect(calls[0]).toEqual(
      expect.objectContaining({ executionId: EXECUTION_ID, stepId: 'loop', loopType: 'foreach' })
    );
  });

  it('cancels a while loop stopped at boundary 2 after exactly 2 iteration bodies', async () => {
    registerStopAt('while', 2);

    await fixture.runWorkflow({
      workflowYaml: `
steps:
  - name: loop
    type: while
    condition: \${{ while.iteration < 100 }}
    max-iterations: 100
    steps:
      - name: body
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: 'iteration {{while.iteration}}'
`,
    });

    expectCancelledBySystem();
    expect(stepsById('body')).toHaveLength(2);
    expect(stepsById('loop')[0].status).toBe(ExecutionStatus.CANCELLED);
  });

  it('runs the whole loop when the guard throws (fail open)', async () => {
    setGuards([
      {
        id: 'broken',
        onLoopIteration: async () => {
          throw new Error('spend read failed');
        },
      },
    ]);

    await fixture.runWorkflow({
      workflowYaml: `
steps:
  - name: loop
    type: foreach
    foreach: '["a","b","c"]'
    steps:
      - name: body
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: x
`,
    });

    expect(execution()?.status).toBe(ExecutionStatus.COMPLETED);
    expect(stepsById('body')).toHaveLength(3);
  });

  describe.each(['workflow.execute', 'workflow.executeAsync'] as const)(
    'a parent whose %s child is refused',
    (stepType) => {
      beforeEach(() => {
        jest.spyOn(WorkflowRepository.prototype, 'getWorkflow').mockResolvedValue({
          id: 'child-workflow',
          enabled: true,
          valid: true,
          definition: { steps: [] },
        } as unknown as EsWorkflow);
        jest
          .mocked(fixture.workflowsExecutionEngineMock.executeWorkflow)
          .mockImplementation(async () => {
            fixture.workflowExecutionRepositoryMock.workflowExecutions.set('child-exec', {
              id: 'child-exec',
              workflowId: 'child-workflow',
              spaceId: 'fake_space_id',
              status: ExecutionStatus.SKIPPED,
              cancellationReason: REASON,
              cancelledBy: 'system',
            } as unknown as EsWorkflowExecution);
            return { workflowExecutionId: 'child-exec', skippedReason: REASON };
          });
      });

      it('skips the step with the reason, runs the next step and completes the parent', async () => {
        await fixture.runWorkflow({
          workflowYaml: `
steps:
  - name: call_child
    type: ${stepType}
    with:
      workflow-id: child-workflow
  - name: next
    type: slack
    connector-id: ${FakeConnectors.slack1.name}
    with:
      message: next
`,
        });

        const [callChild] = stepsById('call_child');
        expect(callChild.status).toBe(ExecutionStatus.SKIPPED);
        expect(callChild.error).toBeUndefined();
        expect(callChild.output).toEqual(
          expect.objectContaining({
            executionId: 'child-exec',
            status: 'skipped',
            reason: REASON,
          })
        );
        expect(stepsById('next')[0].status).toBe(ExecutionStatus.COMPLETED);
        expect(execution()?.status).toBe(ExecutionStatus.COMPLETED);
        expect(execution()?.error).toBeUndefined();
        expect(fixture.workflowsExecutionEngineMock.triggerEvents.emitEvent).not.toHaveBeenCalled();
      });
    }
  );
});
