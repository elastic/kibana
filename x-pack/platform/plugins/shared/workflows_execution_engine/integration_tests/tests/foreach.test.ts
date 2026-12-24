/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import { ExecutionStatus } from '@kbn/workflows';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowRunFixture } from '../workflow_run_fixture';

describe('workflow with foreach', () => {
  let workflowRunFixture: WorkflowRunFixture;
  let outerArrayExpression: string;
  let innerArray: string[];

  beforeEach(async () => {
    workflowRunFixture = new WorkflowRunFixture();
  });

  function buildYaml() {
    return `
consts:
  outerForeachArray: '${outerArrayExpression}'
steps:
  - name: outerForeachStep
    foreach: '{{consts.outerForeachArray}}'
    type: foreach
    steps:
      - name: outerForeachChildConnectorStep
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: 'Foreach item: {{foreach.item}}; Foreach index: {{foreach.index}}; Foreach total: {{foreach.total}}'
      - name: innerForeachStep
        foreach: '{{inputs.innerArray}}'
        type: foreach
        steps:
          - name: innerForeachChildConnectorStep
            type: slack
            connector-id: ${FakeConnectors.slack2.name}
            with:
              message: 'OuterForeach index: {{steps.outerForeachStep.index}}; InnerForeach item: {{foreach.item}}; InnerForeach index: {{foreach.index}}; InnerForeach total: {{foreach.total}}'
`;
  }

  it('should successfully execute workflow', async () => {
    outerArrayExpression = JSON.stringify(['outer1', 'outer2']);
    innerArray = ['inner1', 'inner2', 'inner3'];
    await workflowRunFixture.runWorkflow({
      workflowYaml: buildYaml(),
      inputs: { innerArray },
    });
    const workflowExecutionDoc =
      workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
        'fake_workflow_execution_id'
      );
    expect(workflowExecutionDoc?.status).toBe(ExecutionStatus.COMPLETED);
    expect(workflowExecutionDoc?.error).toBe(undefined);
    expect(workflowExecutionDoc?.scopeStack).toEqual([]);
  });

  describe('outer foreach checks', () => {
    let outerArray: string[];

    beforeEach(() => {
      outerArray = ['outer1', 'outer2'];
      outerArrayExpression = JSON.stringify(outerArray);
      innerArray = ['inner1', 'inner2', 'inner3'];
    });

    it('should have correct amount of outerForeachChildConnectorStep executions', async () => {
      await workflowRunFixture.runWorkflow({
        workflowYaml: buildYaml(),
        inputs: { innerArray },
      });
      const outerForeachChildConnectorStepExecutions = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      ).filter((se) => se.stepId === 'outerForeachChildConnectorStep');
      expect(outerForeachChildConnectorStepExecutions.length).toBe(2);
      outerArray.forEach((item, index) => {
        expect((outerForeachChildConnectorStepExecutions[index].input as JsonObject).message).toBe(
          `Foreach item: ${item}; Foreach index: ${index}; Foreach total: 2`
        );
        expect(outerForeachChildConnectorStepExecutions[index].status).toBe(
          ExecutionStatus.COMPLETED
        );
      });
    });

    it('should invoke connector with correct foreach context in outerForeachChildConnectorStep', async () => {
      await workflowRunFixture.runWorkflow({
        workflowYaml: buildYaml(),
        inputs: { innerArray },
      });
      outerArray.forEach((item, index) => {
        expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            id: FakeConnectors.slack1.id,
            params: {
              message: `Foreach item: ${item}; Foreach index: ${index}; Foreach total: 2`,
            },
          })
        );
      });
    });
  });

  describe('inner foreach checks', () => {
    let outerArray: string[];

    beforeEach(() => {
      outerArray = ['outer1', 'outer2'];
      outerArrayExpression = JSON.stringify(outerArray);
      innerArray = ['inner1', 'inner2', 'inner3'];
    });

    it('should have correct amount of innerForeachChildConnectorStep executions', async () => {
      await workflowRunFixture.runWorkflow({
        workflowYaml: buildYaml(),
        inputs: { innerArray },
      });
      const stepExecutions = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      ).filter((se) => se.stepId === 'innerForeachChildConnectorStep');
      expect(stepExecutions.length).toBe(6);
    });

    it('should have correct amount of innerForeachStep executions', async () => {
      await workflowRunFixture.runWorkflow({
        workflowYaml: buildYaml(),
        inputs: { innerArray },
      });
      const stepExecutions = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      ).filter((se) => se.stepId === 'innerForeachStep');
      expect(stepExecutions.length).toBe(outerArray.length);
    });

    it('persists nested iteration steps with item snapshots and stacked scopes', async () => {
      await workflowRunFixture.runWorkflow({
        workflowYaml: buildYaml(),
        inputs: { innerArray },
      });
      const stepExecutions = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      );
      const iterations = stepExecutions.filter((se) => se.stepType === 'foreach-iteration');
      const outerIterations = iterations.filter(
        (se) =>
          se.scopeStack?.some((frame) => frame.stepId === 'outerForeachStep') &&
          !se.scopeStack?.some((frame) => frame.stepId === 'innerForeachStep')
      );
      const innerIterations = iterations.filter((se) =>
        se.scopeStack?.some((frame) => frame.stepId === 'innerForeachStep')
      );

      expect(outerIterations).toHaveLength(outerArray.length);
      expect(innerIterations).toHaveLength(outerArray.length * innerArray.length);

      const outerForeach = stepExecutions.find((se) => se.stepId === 'outerForeachStep');
      expect(outerForeach?.input).toEqual(
        expect.objectContaining({
          items: outerArray,
        })
      );

      outerArray.forEach((item, index) => {
        const iteration = outerIterations.find((se) => se.stepId === `iteration-${index}`);
        expect(iteration?.input).toEqual({ item });
      });

      outerArray.forEach((_, outerIndex) => {
        innerArray.forEach((innerItem, innerIndex) => {
          const iteration = innerIterations.find(
            (se) =>
              se.stepId === `iteration-${innerIndex}` &&
              se.scopeStack?.some((frame) => frame.stepId === `iteration-${outerIndex}`)
          );
          expect(iteration?.input).toEqual({ item: innerItem });
        });
      });

      const innerChild = stepExecutions.find(
        (se) =>
          se.stepId === 'innerForeachChildConnectorStep' &&
          se.scopeStack?.some((frame) => frame.stepId === 'iteration-0') &&
          se.scopeStack?.some((frame) => frame.stepId === 'innerForeachStep')
      );
      const childStepIds = innerChild?.scopeStack?.map((frame) => frame.stepId) ?? [];
      expect(childStepIds).toEqual(
        expect.arrayContaining([
          'outerForeachStep',
          'iteration-0',
          'innerForeachStep',
          'iteration-0',
        ])
      );
      const innerForeachIndex = childStepIds.lastIndexOf('innerForeachStep');
      const outerForeachIndex = childStepIds.indexOf('outerForeachStep');
      expect(outerForeachIndex).toBeGreaterThanOrEqual(0);
      expect(innerForeachIndex).toBeGreaterThan(outerForeachIndex);
    });

    it('should invoke connector with correct foreach context in innerForeachChildConnectorStep', async () => {
      await workflowRunFixture.runWorkflow({
        workflowYaml: buildYaml(),
        inputs: { innerArray },
      });

      outerArray.forEach((_, outerIndex) => {
        innerArray.forEach((innerItem, innerIndex) => {
          expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              id: FakeConnectors.slack2.id,
              params: {
                message: `OuterForeach index: ${outerIndex}; InnerForeach item: ${innerItem}; InnerForeach index: ${innerIndex}; InnerForeach total: 3`,
              },
            })
          );
        });
      });
    });

    it('should resolve steps.outerForeachStep.item in inner foreach child step', async () => {
      const yaml = `
consts:
  outerForeachArray: '${outerArrayExpression}'
steps:
  - name: outerForeachStep
    foreach: '{{consts.outerForeachArray}}'
    type: foreach
    steps:
      - name: innerForeachStep
        foreach: '{{inputs.innerArray}}'
        type: foreach
        steps:
          - name: innerForeachChildConnectorStep
            type: slack
            connector-id: ${FakeConnectors.slack2.name}
            with:
              message: 'OuterItem: {{steps.outerForeachStep.item}}; InnerItem: {{foreach.item}}'
`;
      await workflowRunFixture.runWorkflow({
        workflowYaml: yaml,
        inputs: { innerArray },
      });

      outerArray.forEach((outerItem) => {
        innerArray.forEach((innerItem) => {
          expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              id: FakeConnectors.slack2.id,
              params: {
                message: `OuterItem: ${outerItem}; InnerItem: ${innerItem}`,
              },
            })
          );
        });
      });
    });

    it('should resolve steps.outerForeachStep.item when the template does not mention foreach', async () => {
      const yaml = `
consts:
  outerForeachArray: '${outerArrayExpression}'
steps:
  - name: outerForeachStep
    foreach: '{{consts.outerForeachArray}}'
    type: foreach
    steps:
      - name: innerForeachStep
        foreach: '{{inputs.innerArray}}'
        type: foreach
        steps:
          - name: innerForeachChildConnectorStep
            type: slack
            connector-id: ${FakeConnectors.slack2.name}
            with:
              message: 'OuterItem: {{steps.outerForeachStep.item}}'
`;
      await workflowRunFixture.runWorkflow({
        workflowYaml: yaml,
        inputs: { innerArray },
      });

      outerArray.forEach((outerItem) => {
        innerArray.forEach(() => {
          expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              id: FakeConnectors.slack2.id,
              params: {
                message: `OuterItem: ${outerItem}`,
              },
            })
          );
        });
      });
    });

    it('should resolve steps.outerForeachStep.index and total in inner foreach child step', async () => {
      const yaml = `
consts:
  outerForeachArray: '${outerArrayExpression}'
steps:
  - name: outerForeachStep
    foreach: '{{consts.outerForeachArray}}'
    type: foreach
    steps:
      - name: innerForeachStep
        foreach: '{{inputs.innerArray}}'
        type: foreach
        steps:
          - name: innerForeachChildConnectorStep
            type: slack
            connector-id: ${FakeConnectors.slack2.name}
            with:
              message: 'idx:{{steps.outerForeachStep.index}};total:{{steps.outerForeachStep.total}}'
`;
      await workflowRunFixture.runWorkflow({
        workflowYaml: yaml,
        inputs: { innerArray },
      });

      outerArray.forEach((_, outerIndex) => {
        innerArray.forEach(() => {
          expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              id: FakeConnectors.slack2.id,
              params: {
                message: `idx:${outerIndex};total:${outerArray.length}`,
              },
            })
          );
        });
      });
    });
  });

  describe('triple-nested foreach', () => {
    it('should resolve outer and middle foreach context from the innermost step', async () => {
      const outerItems = ['A', 'B'];
      const middleItems = ['x', 'y'];
      const innerItems = ['1', '2'];
      const yaml = `
consts:
  outerArray: '${JSON.stringify(outerItems)}'
  middleArray: '${JSON.stringify(middleItems)}'
  innerArray: '${JSON.stringify(innerItems)}'
steps:
  - name: outerLoop
    foreach: '{{consts.outerArray}}'
    type: foreach
    steps:
      - name: middleLoop
        foreach: '{{consts.middleArray}}'
        type: foreach
        steps:
          - name: innerLoop
            foreach: '{{consts.innerArray}}'
            type: foreach
            steps:
              - name: leafStep
                type: slack
                connector-id: ${FakeConnectors.slack1.name}
                with:
                  message: 'o:{{steps.outerLoop.item}};m:{{steps.middleLoop.item}};i:{{foreach.item}}'
`;
      await workflowRunFixture.runWorkflow({ workflowYaml: yaml });

      outerItems.forEach((outerItem) => {
        middleItems.forEach((middleItem) => {
          innerItems.forEach((innerItem) => {
            expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
              expect.objectContaining({
                id: FakeConnectors.slack1.id,
                params: {
                  message: `o:${outerItem};m:${middleItem};i:${innerItem}`,
                },
              })
            );
          });
        });
      });
    });
  });

  describe('foreach item snapshot when the source list mutates', () => {
    it('keeps iteration input and {{foreach.item}} on the enter-time list', async () => {
      const yaml = `
steps:
  - name: seed
    type: data.set
    with:
      items:
        - a
        - b
  - name: loop
    foreach: '{{variables.items}}'
    type: foreach
    steps:
      - name: logItem
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: '{{foreach.item}}'
      - name: mutate
        type: data.set
        with:
          items:
            - x
            - y
`;
      await workflowRunFixture.runWorkflow({ workflowYaml: yaml });
      const workflowExecutionDoc =
        workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
          'fake_workflow_execution_id'
        );
      expect(workflowExecutionDoc?.status).toBe(ExecutionStatus.COMPLETED);

      expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          id: FakeConnectors.slack1.id,
          params: { message: 'a' },
        })
      );
      expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          id: FakeConnectors.slack1.id,
          params: { message: 'b' },
        })
      );
      expect(workflowRunFixture.unsecuredActionsClientMock.execute).not.toHaveBeenCalledWith(
        expect.objectContaining({
          id: FakeConnectors.slack1.id,
          params: { message: 'y' },
        })
      );

      const iterations = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      ).filter((se) => se.stepType === 'foreach-iteration');
      expect(iterations.find((se) => se.stepId === 'iteration-0')?.input).toEqual({ item: 'a' });
      expect(iterations.find((se) => se.stepId === 'iteration-1')?.input).toEqual({ item: 'b' });
    });
  });

  describe('nested foreach list rebuilt from {{ foreach.item }}', () => {
    it('resolves foreach.items after the snapshotted list is removed', async () => {
      // One inner item so resume only covers the context rebuild, not the next
      // enter-foreach-iteration that also re-reads the stripped input.
      const outerItem = ['a'];
      const yaml = `
consts:
  groups: '${JSON.stringify([outerItem])}'
steps:
  - name: outer
    foreach: '{{consts.groups}}'
    type: foreach
    steps:
      - name: inner
        foreach: '{{ foreach.item }}'
        type: foreach
        steps:
          - name: pause
            type: wait
            with:
              duration: 20m
          - name: log
            type: slack
            connector-id: ${FakeConnectors.slack1.name}
            with:
              message: 'items:{{ foreach.items | json }};item:{{ foreach.item }}'
`;
      await workflowRunFixture.runWorkflow({ workflowYaml: yaml });
      expect(
        workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
          'fake_workflow_execution_id'
        )?.status
      ).toBe(ExecutionStatus.WAITING);

      const innerForeach = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      ).find((step) => step.stepId === 'inner');
      expect(innerForeach?.input).toEqual(
        expect.objectContaining({
          foreach: '{{ foreach.item }}',
          items: outerItem,
        })
      );

      // Older runs stored only the expression. Drop the list so resume must
      // rebuild it from the outer item.
      await workflowRunFixture.executionsIoClient.bulk({
        items: [
          {
            operation: 'upsert',
            document: {
              id: `input:${innerForeach!.id}`,
              executionId: innerForeach!.id,
              type: 'input',
              value: { foreach: '{{ foreach.item }}' },
              size: 40,
              '@timestamp': new Date().toISOString(),
            },
          },
        ],
      });

      await workflowRunFixture.driveToTerminal();

      const execution = workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
        'fake_workflow_execution_id'
      );
      expect(execution?.status).toBe(ExecutionStatus.COMPLETED);
      expect(execution?.error).toBeUndefined();

      expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          id: FakeConnectors.slack1.id,
          params: {
            message: `items:${JSON.stringify(outerItem)};item:a`,
          },
        })
      );
    });
  });

  describe('foreach with native YAML array', () => {
    function createYamlSpecWith(
      items: string[],
      options: { inline: boolean; customMessage?: string }
    ) {
      // inline: ["a", "b", "c"]
      // not inline:
      //   - a
      //   - b
      //   - c
      const itemsString = options.inline
        ? `["${items.join('", "')}"]`
        : `\n      - ${items.join('\n      - ')}`;
      return `steps:
  - name: nativeForeach
    type: foreach
    foreach: ${itemsString}
    steps:
      - name: childStep
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: '${options.customMessage ?? 'Item: {{foreach.item}}'}'`;
    }

    const FOREACH_VALUES = [
      { values: ['alpha', 'beta', 'gamma'], inline: false },
      { values: ['alpha', 'beta', 'gamma'], inline: true },
    ];

    it.each(FOREACH_VALUES)(
      'should resolve foreach.item for each element in a native array inline: $inline',
      async ({ values, inline }) => {
        const yaml = createYamlSpecWith(values, { inline });
        await workflowRunFixture.runWorkflow({ workflowYaml: yaml });

        const workflowExecution =
          workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
            'fake_workflow_execution_id'
          );
        expect(workflowExecution?.status).toBe(ExecutionStatus.COMPLETED);

        values.forEach((item) => {
          expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              id: FakeConnectors.slack1.id,
              params: { message: `Item: ${item}` },
            })
          );
        });
      }
    );

    it('should resolve foreach.item correctly with a native array using context variables', async () => {
      const yaml = `
triggers:
  - type: manual
    inputs:
      type: object
      properties:
        James:
          type: string
          default: "foo"
        Laura:
          type: string
          default: "bar" 
steps:
  - name: process_items
    type: foreach
    foreach: 
      - name: "James"
        surname: "{{inputs.James}}"
      - name: "Laura"
        surname: "{{inputs.Laura}}"
    steps:
      - name: log_item
        type: slack
        connector-id: ${FakeConnectors.slack1.name}
        with:
          message: "Item: {{ foreach.item | json}}"`;
      await workflowRunFixture.runWorkflow({
        workflowYaml: yaml,
        inputs: {},
      });

      const workflowExecution =
        workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
          'fake_workflow_execution_id'
        );
      expect(workflowExecution?.status).toBe(ExecutionStatus.COMPLETED);

      [
        { name: 'James', surname: 'foo' },
        { name: 'Laura', surname: 'bar' },
      ].forEach((item) => {
        expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            id: FakeConnectors.slack1.id,
            params: { message: `Item: ${JSON.stringify(item)}` },
          })
        );
      });
    });

    it.each(FOREACH_VALUES)(
      'should resolve foreach.index and foreach.total for a native array inline: $inline',
      async ({ values, inline }) => {
        const yaml = createYamlSpecWith(values, {
          inline,
          customMessage: 'idx:{{foreach.index}};total:{{foreach.total}}',
        });
        await workflowRunFixture.runWorkflow({ workflowYaml: yaml });

        const workflowExecution =
          workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
            'fake_workflow_execution_id'
          );
        expect(workflowExecution?.status).toBe(ExecutionStatus.COMPLETED);

        values.forEach((_, index) => {
          expect(workflowRunFixture.unsecuredActionsClientMock.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              id: FakeConnectors.slack1.id,
              params: { message: `idx:${index};total:${values.length}` },
            })
          );
        });
      }
    );
  });

  describe('foreach body failure', () => {
    it('fails the active iteration and foreach without starting later items', async () => {
      const yaml = `
steps:
  - name: loop
    foreach: '["a","b"]'
    type: foreach
    steps:
      - name: body
        type: ${FakeConnectors.constantlyFailing.actionTypeId}
        connector-id: ${FakeConnectors.constantlyFailing.name}
        with:
          message: 'fail'
`;
      await workflowRunFixture.runWorkflow({ workflowYaml: yaml });

      const execution = workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
        'fake_workflow_execution_id'
      );
      expect(execution?.status).toBe(ExecutionStatus.FAILED);

      const stepExecutions = Array.from(
        workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
      );
      const foreachStep = stepExecutions.find((se) => se.stepId === 'loop');
      const iteration0 = stepExecutions.find(
        (se) => se.stepId === 'iteration-0' && se.stepType === 'foreach-iteration'
      );
      const iteration1 = stepExecutions.find(
        (se) => se.stepId === 'iteration-1' && se.stepType === 'foreach-iteration'
      );

      expect(iteration0?.status).toBe(ExecutionStatus.FAILED);
      expect(foreachStep?.status).toBe(ExecutionStatus.FAILED);
      expect(iteration1).toBeUndefined();
    });
  });

  describe.each(['${{inputs.notExistingInput}}', 'not array', '["broken", json]'])(
    'when invalid array is provided to foreach (%s)',
    (outerArrayTestCase) => {
      beforeEach(async () => {
        outerArrayExpression = outerArrayTestCase;
        await workflowRunFixture.runWorkflow({
          workflowYaml: buildYaml(),
          inputs: { innerArray },
        });
      });

      it('should fail the workflow with appropriate error message', async () => {
        const workflowExecution =
          await workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
            'fake_workflow_execution_id'
          );
        const error =
          await workflowRunFixture.workflowExecutionRepositoryMock.workflowExecutions.get(
            'fake_workflow_execution_id'
          )?.error;
        expect(error).toBeDefined();
        expect(workflowExecution?.status).toBe(ExecutionStatus.FAILED);
      });

      it('should have only one step execution for outerForeachStep with failed status', async () => {
        const outerForeachStepExecutions = Array.from(
          workflowRunFixture.stepExecutionRepositoryMock.stepExecutions.values()
        ).filter((se) => se.stepId === 'outerForeachStep');
        expect(outerForeachStepExecutions.length).toBe(1);
        expect(outerForeachStepExecutions[0].status).toBe(ExecutionStatus.FAILED);
      });
    }
  );
});
