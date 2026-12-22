/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type {
  ConnectorStep,
  EsWorkflowExecution,
  EsWorkflowStepExecution,
  ForEachStep,
  StackFrame,
  WorkflowYaml,
} from '@kbn/workflows';
import type { AtomicGraphNode } from '@kbn/workflows/graph';
import { WorkflowGraph } from '@kbn/workflows/graph';
import {
  executionIoId,
  MAIN_VARIABLE_SCOPE,
  parseExecutionIoId,
  variableExecutionIoId,
} from '@kbn/workflows/server';
import { mockContextDependencies } from '../../execution_functions/__mock__/context_dependencies';
import { callKibanaApi } from '../../lib/call_kibana_api';
import { WorkflowTemplatingEngine } from '../../templating_engine';
import type { StepIoRef, StepIoService } from '../step_io_service';
import { WorkflowContextManager } from '../workflow_context_manager';
import type { WorkflowExecutionState } from '../workflow_execution_state';

const dependencies = mockContextDependencies();

jest.mock('../../lib/call_kibana_api', () => ({
  callKibanaApi: jest.fn(),
}));

jest.mock('../../utils', () => ({
  ...jest.requireActual<typeof import('../../utils')>('../../utils'),
  buildStepExecutionId: jest.fn().mockImplementation((executionId: string, stepId: string) => {
    return `${stepId}_generated`;
  }),
  getKibanaUrl: jest.fn().mockReturnValue('http://localhost:5601'),
  buildWorkflowExecutionUrl: jest
    .fn()
    .mockImplementation(
      (
        kibanaUrl: string,
        spaceId: string,
        workflowId: string,
        executionId: string,
        stepExecutionId?: string
      ) => {
        const spacePrefix = spaceId === 'default' ? '' : `/s/${spaceId}`;
        const baseUrl = `${kibanaUrl}${spacePrefix}/app/workflows/${workflowId}`;
        const params = new URLSearchParams({
          executionId,
          tab: 'executions',
        });
        if (stepExecutionId) {
          params.set('stepExecutionId', stepExecutionId);
        }
        return `${baseUrl}?${params.toString()}`;
      }
    ),
}));

describe('WorkflowContextManager', () => {
  const fakeNode: AtomicGraphNode = {
    id: 'testStep',
    type: 'atomic',
    stepId: 'fake_id',
    stepType: 'fake_type',
    configuration: {},
  };
  /** References `variables`, so prepareContext loads data.set outputs. */
  const variablesNode: AtomicGraphNode = {
    ...fakeNode,
    configuration: { message: '{{ variables.channel }}' },
  };
  /** References `foreach.item`, so prepareContext loads open foreach inputs. */
  const foreachNode: AtomicGraphNode = {
    ...fakeNode,
    configuration: { message: '{{ foreach.item }}' },
  };
  const fakeStackFrames: StackFrame[] = [];

  function createTestContainer(
    workflow: WorkflowYaml,
    options: { stackFrames?: StackFrame[]; node?: AtomicGraphNode } = {}
  ) {
    const stackFrames = options.stackFrames ?? fakeStackFrames;
    const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(workflow);
    const workflowExecutionState: WorkflowExecutionState = {} as WorkflowExecutionState;
    workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
      scopeStack: [] as StackFrame[],
      workflowDefinition: workflow,
    } as EsWorkflowExecution);
    workflowExecutionState.getStepExecution = jest
      .fn()
      .mockReturnValue({} as EsWorkflowStepExecution);
    workflowExecutionState.getLatestStepExecution = jest
      .fn()
      .mockReturnValue({} as EsWorkflowStepExecution);
    const templatingEngineMock = {} as unknown as WorkflowTemplatingEngine;
    templatingEngineMock.render = jest.fn().mockImplementation((...args: unknown[]) => args[0]);
    templatingEngineMock.evaluateExpression = jest
      .fn()
      .mockImplementation((...args: unknown[]) => args[0]);
    templatingEngineMock.extractGlobalVariableSegments = jest.fn().mockReturnValue([]);

    // Provide a dummy esClient as required by ContextManagerInit
    const esClient = {
      // Add only the minimal mock implementation needed for tests
      search: jest.fn(),
      index: jest.fn(),
      get: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    } as any;

    workflowExecutionState.getLatestStepExecution = jest
      .fn()
      .mockReturnValue({} as EsWorkflowStepExecution);
    workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([]);
    workflowExecutionState.getWorkflowExecutionId = jest.fn().mockReturnValue('test-execution-id');
    workflowExecutionState.getWorkflowExecutionScopeStack = jest.fn().mockReturnValue([]);
    // Fixtures mocked through `getAllStepExecutions` often omit `id`; synthesize a stable one so
    // the service mock can resolve their baked-in output by id.
    const withFixtureId = <
      T extends { id?: string; stepId?: string; globalExecutionIndex?: number },
    >(
      exec: T,
      index: number
    ): T & { id: string; stepId: string; input?: unknown; output?: unknown } => ({
      ...exec,
      id: exec.id ?? `fixture_${exec.globalExecutionIndex ?? index}`,
      stepId: exec.stepId ?? `fixture_step_${exec.globalExecutionIndex ?? index}`,
    });
    // Tests mock `getAllStepExecutions`; derive the data.set index from it.
    workflowExecutionState.getDataSetStepExecutions = jest.fn(() =>
      workflowExecutionState
        .getAllStepExecutions()
        .map(withFixtureId)
        .filter((exec) => exec.stepType === 'data.set')
    );

    // Tests bake input/output onto step executions. Serve them through readBatch.
    const readIo = (id: string, field: 'input' | 'output'): unknown => {
      const exec = workflowExecutionState.getStepExecution(id) as
        | { input?: unknown; output?: unknown }
        | undefined;
      if (exec?.[field] !== undefined) return exec[field];
      return workflowExecutionState
        .getAllStepExecutions()
        .map(withFixtureId)
        .find((candidate) => candidate.id === id)?.[field];
    };
    workflowExecutionState.getDataSetStepExecutionCount = jest.fn(
      () => workflowExecutionState.getDataSetStepExecutions().length
    );
    const stepIoService = {
      readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
        const values = new Map<string, unknown>();
        for (const { ioId } of refs) {
          const parsed = parseExecutionIoId(ioId);
          if (parsed?.type === 'input' || parsed?.type === 'output') {
            const value = readIo(parsed.executionId, parsed.type);
            if (value !== undefined) values.set(ioId, value);
          }
        }
        return values;
      }),
      write: jest.fn(),
      getOutputSizeStats: jest.fn(() => ({ totalBytes: 0, stepCount: 0 })),
    } as unknown as StepIoService;

    const underTest = new WorkflowContextManager({
      templateEngine: templatingEngineMock,
      node: options.node ?? fakeNode,
      stackFrames,
      workflowExecutionGraph,
      workflowExecutionState,
      stepIoService,
      esClient,
      dependencies,
      fakeRequest: {} as KibanaRequest,
      coreStart: {} as CoreStart,
    });

    return {
      workflowExecutionGraph,
      workflowExecutionState,
      stepIoService,
      underTest,
      esClient,
      templatingEngineMock,
    };
  }

  describe('consts', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {
        CONST_1: 'value1',
        CONST_2: 42,
      },
      triggers: [],
      steps: [],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
    });

    it('should have consts from workflow', () => {
      const stepContext = testContainer.underTest.getContext();
      expect(stepContext.consts).toEqual({
        CONST_1: 'value1',
        CONST_2: 42,
      });
    });

    it('should override consts with mocked data', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
        context: {
          contextOverride: {
            consts: {
              CONST_2: 900,
              NEW_CONST: 'new const',
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      const context = testContainer.underTest.getContext();
      expect(context.consts).toEqual({
        CONST_1: 'value1',
        CONST_2: 900,
        NEW_CONST: 'new const',
      });
    });
  });

  describe('event', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
    });

    it('should have event from execution context', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        scopeStack: [] as StackFrame[],
        workflowDefinition: workflow,
        context: {
          event: {
            name: 'alert',
            severity: 'high',
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);
      const stepContext = testContainer.underTest.getContext();
      expect(stepContext.event).toEqual({
        name: 'alert',
        severity: 'high',
      });
    });

    it('should override event context with mocked data', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
        context: {
          contextOverride: {
            event: {
              alert: {
                name: 'Vulnerability',
              },
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      const context = testContainer.underTest.getContext();
      expect(context.event).toEqual({
        alert: {
          name: 'Vulnerability',
        },
      });
    });
  });

  describe('inputs', () => {
    const workflow = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [
        {
          type: 'manual',
          inputs: [
            {
              name: 'name',
              type: 'string',
              required: false,
              default: '',
            },
          ],
        },
      ],
      steps: [],
    } as WorkflowYaml;
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
    });

    it('should have inputs from execution context', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        scopeStack: [] as StackFrame[],
        workflowDefinition: workflow,
        context: {
          inputs: {
            name: 'test',
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);
      const stepContext = testContainer.underTest.getContext();
      expect(stepContext.inputs).toEqual({
        name: 'test',
      });
    });

    it('should override inputs from mock', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
        context: {
          inputs: {
            remainingKey: 'some string',
            overridenKey: true,
          },
          contextOverride: {
            inputs: {
              overridenKey: false,
              newKey: 123,
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      const context = testContainer.underTest.getContext();
      expect(context.inputs).toEqual({
        name: '', // Default value from workflow definition
        remainingKey: 'some string',
        overridenKey: false,
        newKey: 123,
      });
    });
  });

  describe('variables', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(async () => {
      testContainer = createTestContainer(workflow, { node: variablesNode });
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            channel: '#one-workflow',
            retries: 3,
          },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
      ]);
      await testContainer.underTest.prepareContext();
    });

    it('should have variables from data.set steps', () => {
      const stepContext = testContainer.underTest.getContext();
      expect(stepContext.variables).toEqual({
        channel: '#one-workflow',
        retries: 3,
      });
    });

    it('should override variables with mocked data', async () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
        context: {
          contextOverride: {
            variables: {
              channel: '#mocked-channel',
              newVariable: 'new variable',
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);
      await testContainer.underTest.prepareContext();

      const context = testContainer.underTest.getContext();
      expect(context.variables).toEqual({
        channel: '#mocked-channel',
        retries: 3,
        newVariable: 'new variable',
      });
    });
  });

  describe('workflow context', () => {
    let testContainer: ReturnType<typeof createTestContainer>;
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [],
    };

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        workflowId: 'fake-workflow-id',
        spaceId: 'fake-space-id',
        scopeStack: [] as StackFrame[],
      } as EsWorkflowExecution);
    });

    it('should return workflow id in workflow context', () => {
      const context = testContainer.underTest.getContext();
      expect(context.workflow.id).toBe('fake-workflow-id');
    });

    it('should return spaceId in workflow context', () => {
      const context = testContainer.underTest.getContext();
      expect(context.workflow.spaceId).toBe('fake-space-id');
    });

    it('should return workflow name in workflow context', () => {
      const context = testContainer.underTest.getContext();
      expect(context.workflow.name).toBe('Test Workflow');
    });

    describe('enabled flag', () => {
      it('should return true in enabled flag if workflow is enabled', () => {
        workflow.enabled = true;
        const context = testContainer.underTest.getContext();
        expect(context.workflow.enabled).toBe(true);
      });

      it('should return false in enabled flag if workflow is disabled', () => {
        workflow.enabled = false;
        const context = testContainer.underTest.getContext();
        expect(context.workflow.enabled).toBe(false);
      });
    });

    it('should override workflow context with mocked data', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        workflowId: 'fake-workflow-id',
        spaceId: 'fake-space-id',
        scopeStack: [] as StackFrame[],
        context: {
          contextOverride: {
            workflow: {
              id: 'mocked-workflow-id',
              name: 'Mocked Workflow Name',
              enabled: false,
              spaceId: 'mocked-space-id',
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      const context = testContainer.underTest.getContext();
      expect(context.workflow.id).toBe('mocked-workflow-id');
      expect(context.workflow.name).toBe('Mocked Workflow Name');
      expect(context.workflow.enabled).toBe(false);
      expect(context.workflow.spaceId).toBe('mocked-space-id');
    });
  });

  describe('execution context', () => {
    let testContainer: ReturnType<typeof createTestContainer>;
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [],
    };

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        id: 'fake-execution-id',
        scopeStack: [] as StackFrame[],
        startedAt: new Date('2023-01-01T00:00:00Z').toISOString(),
      } as EsWorkflowExecution);
    });

    it('should return execution id in execution context', () => {
      const context = testContainer.underTest.getContext();
      expect(context.execution.id).toBe('fake-execution-id');
    });

    it('should return startedAt', () => {
      const context = testContainer.underTest.getContext();
      expect(context.execution.startedAt).toEqual(new Date('2023-01-01T00:00:00Z'));
    });

    describe('isTestRun flag', () => {
      it('should return true in isTestRun flag if isTestRun in workflow execution is true', () => {
        testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
          workflowDefinition: workflow,
          scopeStack: [] as StackFrame[],
          isTestRun: true,
        } as EsWorkflowExecution);
        const context = testContainer.underTest.getContext();
        expect(context.execution.isTestRun).toBe(true);
      });

      it.each([undefined, null, false])(
        'should return false in isTestRun flag if isTestRun in workflow execution is %s',
        (isTestRun) => {
          testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
            workflowDefinition: workflow,
            scopeStack: [] as StackFrame[],
            isTestRun,
          } as EsWorkflowExecution);
          const context = testContainer.underTest.getContext();
          expect(context.execution.isTestRun).toBe(false);
        }
      );

      it('should enrich execution context with mocked data', () => {
        testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
          workflowDefinition: workflow,
          id: 'fake-execution-id',
          scopeStack: [] as StackFrame[],
          startedAt: new Date('2023-01-01T00:00:00Z').toISOString(),
          context: {
            contextOverride: {
              execution: {
                id: 'mocked-execution-id',
                isTestRun: true,
                startedAt: new Date('2024-01-01T00:00:00Z'),
              },
            },
          } as Record<string, any>,
        } as EsWorkflowExecution);

        const context = testContainer.underTest.getContext();
        expect(context.execution.id).toBe('mocked-execution-id');
        expect(context.execution.isTestRun).toBe(true);
        expect(context.execution.startedAt).toEqual(new Date('2024-01-01T00:00:00Z'));
      });
    });
  });

  describe('foreach scope state', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [
        {
          name: 'outerForeachStep',
          type: 'foreach',
          foreach: JSON.stringify(['item1', 'item2', 'item3']),
          steps: [
            {
              name: 'innerForeachStep',
              type: 'foreach',
              foreach: JSON.stringify(['1', '2', '3']),
              steps: [
                {
                  name: 'innerLogStep',
                  type: 'console',
                  with: {
                    message: 'Anything',
                  },
                } as ConnectorStep,
              ],
            } as ForEachStep,
          ],
        } as ForEachStep,
        {
          name: 'lastLogStep',
          type: 'console',
          with: {
            message: 'Anything',
          },
        } as ConnectorStep,
      ],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
    });

    it('should have foreach equal to the inner foreach step state for step innerLogStep', async () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'outerForeachStep',
          nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
        },
        {
          stepId: 'innerForeachStep',
          nestedScopes: [{ nodeId: 'enterForeach_innerForeachStep', nodeType: 'enter-foreach' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId) => {
          if (stepExecutionId === 'outerForeachStep_generated') {
            return {
              id: stepExecutionId,
              stepType: 'foreach',
              input: { foreach: JSON.stringify(['item1', 'item2', 'item3']) },
              state: {
                index: 0,
                total: 3,
              },
            };
          }

          if (stepExecutionId === 'innerForeachStep_generated') {
            return {
              id: stepExecutionId,
              stepType: 'foreach',
              input: { foreach: JSON.stringify(['1', '2', '3', '4']) },
              state: {
                index: 1,
                total: 4,
              },
            };
          }
          return undefined;
        });

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();
      expect(context.foreach).toEqual({
        items: ['1', '2', '3', '4'],
        index: 1,
        item: '2',
        total: 4,
      });
    });

    it('should have foreach scope undefined for step lastLogStep', async () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
      } as EsWorkflowExecution);

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();
      expect(context.foreach).toBeUndefined();
    });

    it('should override foreach context', async () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
        context: {
          inputs: {
            remainingKey: 'some string',
            overridenKey: true,
          },
          contextOverride: {
            foreach: {
              item: 'fake',
              index: 200,
              total: 100500,
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();
      expect(context.foreach).toEqual({
        item: 'fake',
        index: 200,
        total: 100500,
      });
    });

    it('should not override foreach context if contextOverride.foreach is not present', async () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'outerForeachStep',
          nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        context: {
          contextOverride: {
            foreach: {
              item: 'fake',
              index: 200,
              total: 100500,
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId) => {
          if (stepExecutionId === 'outerForeachStep_generated') {
            return {
              id: stepExecutionId,
              stepType: 'foreach',
              input: { foreach: JSON.stringify(['item1', 'item2', 'item3']) },
              state: {
                index: 0,
                total: 3,
              },
            };
          }
          return undefined;
        });

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();
      expect(context.foreach).toEqual({
        items: ['item1', 'item2', 'item3'],
        index: 0,
        item: 'item1',
        total: 3,
      });
    });

    it('should populate steps[foreachStepId] with item, items, index, total for a single foreach', async () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'outerForeachStep',
          nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId) => {
          if (stepExecutionId === 'outerForeachStep_generated') {
            return {
              id: stepExecutionId,
              stepId: 'outerForeachStep',
              stepType: 'foreach',
              input: { foreach: JSON.stringify(['item1', 'item2', 'item3']) },
              state: { index: 1, total: 3 },
            };
          }
          return undefined;
        });

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();

      expect(context.steps.outerForeachStep).toEqual(
        expect.objectContaining({
          item: 'item2',
          items: ['item1', 'item2', 'item3'],
          index: 1,
          total: 3,
        })
      );
    });

    it('prefers snapshotted input.items over re-evaluating the foreach expression', async () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'outerForeachStep',
          nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId) => {
          if (stepExecutionId === 'outerForeachStep_generated') {
            return {
              id: stepExecutionId,
              stepId: 'outerForeachStep',
              stepType: 'foreach',
              input: {
                foreach: '{{variables.items}}',
                items: ['a', 'b'],
              },
              state: { index: 1, total: 2 },
            };
          }
          return undefined;
        });
      (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockReturnValue([
        'x',
        'y',
      ]);
      (testContainer.templatingEngineMock.render as jest.Mock).mockReturnValue(['x', 'y']);

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();

      expect(context.foreach).toEqual({
        items: ['a', 'b'],
        item: 'b',
        index: 1,
        total: 2,
      });
    });

    it('reads a dynamic parallel branch item from snapshotted input.items', async () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'fan',
          nestedScopes: [
            {
              nodeId: 'enterParallel_fan',
              nodeType: 'enter-parallel',
              scopeId: '1',
            },
          ],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'exec-1',
        workflowDefinition: workflow,
      } as EsWorkflowExecution);
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId: string) => {
          if (stepExecutionId === 'fan_generated') {
            return {
              id: stepExecutionId,
              stepId: 'fan',
              stepType: 'parallel',
              input: {
                foreach: '{{ steps.list.output }}',
                items: ['a', 'b'],
              },
              state: { total: 2, static: false },
            };
          }
          return undefined;
        });
      (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockReturnValue([
        'x',
        'y',
      ]);
      (testContainer.templatingEngineMock.render as jest.Mock).mockReturnValue(['x', 'y']);

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();

      expect(context.foreach).toEqual({
        items: ['a', 'b'],
        item: 'b',
        index: 1,
        total: 2,
      });
    });

    describe('nested foreach with inner expression {{foreach.item}}', () => {
      const outerItems = [
        ['innerA', 'innerB'],
        ['innerC', 'innerD'],
      ];
      const outerCurrentIndex = 0;
      const outerCurrentItem = outerItems[outerCurrentIndex];
      const innerCurrentIndex = 1;

      beforeEach(() => {
        const stackFrames: StackFrame[] = [
          {
            stepId: 'outerForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
          },
          {
            stepId: 'innerForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_innerForeachStep', nodeType: 'enter-foreach' }],
          },
        ];
        testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
        testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
          workflowDefinition: workflow,
        } as EsWorkflowExecution);
        testContainer.workflowExecutionState.getStepExecution = jest
          .fn()
          .mockImplementation((stepExecutionId) => {
            if (stepExecutionId === 'outerForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepId: 'outerForeachStep',
                stepType: 'foreach',
                input: { foreach: JSON.stringify(outerItems) },
                state: { index: outerCurrentIndex, total: outerItems.length },
              };
            }
            if (stepExecutionId === 'innerForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepId: 'innerForeachStep',
                stepType: 'foreach',
                input: { foreach: '{{foreach.item}}' },
                state: { index: innerCurrentIndex, total: outerCurrentItem.length },
              };
            }
            return undefined;
          });
      });

      it('should resolve inner foreach items from outer current item when inner expression is {{foreach.item}}', async () => {
        (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockImplementation(
          (expr: string, ctx: Record<string, unknown>) => {
            if (expr.includes('foreach.item')) {
              return (ctx as { foreach?: { item: unknown } }).foreach?.item;
            }
            return expr;
          }
        );
        (testContainer.templatingEngineMock.render as jest.Mock).mockImplementation(
          (...args: unknown[]) => args[0]
        );

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.foreach).toEqual({
          items: outerCurrentItem,
          item: outerCurrentItem[innerCurrentIndex],
          index: innerCurrentIndex,
          total: outerCurrentItem.length,
        });
      });

      it('should expose innermost foreach as context.foreach (current loop)', async () => {
        (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockImplementation(
          (expr: string, ctx: Record<string, unknown>) => {
            if (expr.includes('foreach.item')) {
              return (ctx as { foreach?: { item: unknown } }).foreach?.item;
            }
            return expr;
          }
        );
        (testContainer.templatingEngineMock.render as jest.Mock).mockImplementation(
          (...args: unknown[]) => args[0]
        );

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.foreach?.item).toBe('innerB');
        expect(context.foreach?.index).toBe(innerCurrentIndex);
        expect(context.foreach?.total).toBe(outerCurrentItem.length);
        expect(context.foreach?.items).toEqual(['innerA', 'innerB']);
      });

      it('should populate steps[outerForeachStep] with item, items, index, total', async () => {
        (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockImplementation(
          (expr: string, ctx: Record<string, unknown>) => {
            if (expr.includes('foreach.item')) {
              return (ctx as { foreach?: { item: unknown } }).foreach?.item;
            }
            return expr;
          }
        );
        (testContainer.templatingEngineMock.render as jest.Mock).mockImplementation(
          (...args: unknown[]) => args[0]
        );

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.steps.outerForeachStep).toEqual(
          expect.objectContaining({
            item: outerItems[outerCurrentIndex],
            items: outerItems,
            index: outerCurrentIndex,
            total: outerItems.length,
          })
        );
      });

      it('should populate steps[innerForeachStep] with item, items, index, total', async () => {
        (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockImplementation(
          (expr: string, ctx: Record<string, unknown>) => {
            if (expr.includes('foreach.item')) {
              return (ctx as { foreach?: { item: unknown } }).foreach?.item;
            }
            return expr;
          }
        );
        (testContainer.templatingEngineMock.render as jest.Mock).mockImplementation(
          (...args: unknown[]) => args[0]
        );

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.steps.innerForeachStep).toEqual(
          expect.objectContaining({
            item: outerCurrentItem[innerCurrentIndex],
            items: outerCurrentItem,
            index: innerCurrentIndex,
            total: outerCurrentItem.length,
          })
        );
      });

      it('should not overwrite existing step output/input when merging foreach context', async () => {
        (testContainer.templatingEngineMock.evaluateExpression as jest.Mock).mockImplementation(
          (expr: string, ctx: Record<string, unknown>) => {
            if (expr.includes('foreach.item')) {
              return (ctx as { foreach?: { item: unknown } }).foreach?.item;
            }
            return expr;
          }
        );
        (testContainer.templatingEngineMock.render as jest.Mock).mockImplementation(
          (...args: unknown[]) => args[0]
        );
        jest.spyOn(testContainer.workflowExecutionGraph, 'getAllPredecessors').mockReturnValue([
          {
            id: 'outerForeachStep',
            stepId: 'outerForeachStep',
            type: 'enter-foreach',
          } as any,
        ]);
        const outerExecution = {
          id: 'exec-outerForeachStep',
          input: { foreach: JSON.stringify(outerItems) },
          output: { result: 'outerOutput' },
          state: { index: outerCurrentIndex, total: outerItems.length },
        };
        testContainer.workflowExecutionState.getLatestStepExecution = jest
          .fn()
          .mockImplementation((stepId: string) =>
            stepId === 'outerForeachStep' ? outerExecution : undefined
          );
        const previousGetStepExecution = testContainer.workflowExecutionState.getStepExecution;
        testContainer.workflowExecutionState.getStepExecution = jest
          .fn()
          .mockImplementation((executionId: string) => {
            if (executionId === outerExecution.id) {
              return outerExecution;
            }
            return previousGetStepExecution(executionId);
          });
        const readBatch = testContainer.stepIoService.readBatch as jest.Mock;
        const previousReadBatch = readBatch.getMockImplementation();
        readBatch.mockImplementation(async (refs: unknown) => {
          const values = (await previousReadBatch?.(refs)) as Map<string, unknown>;
          values.set(executionIoId('output', outerExecution.id), outerExecution.output);
          return values;
        });

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.steps.outerForeachStep).toEqual(
          expect.objectContaining({
            output: { result: 'outerOutput' },
            item: outerItems[outerCurrentIndex],
            items: outerItems,
            index: outerCurrentIndex,
            total: outerItems.length,
          })
        );
        expect(context.steps.outerForeachStep).not.toHaveProperty('input');
      });
    });

    describe('triple-nested foreach', () => {
      const outerItems = ['A', 'B'];
      const middleItems = ['x', 'y'];
      const innerItems = [1, 2];
      const outerIdx = 1;
      const middleIdx = 0;
      const innerIdx = 1;

      beforeEach(() => {
        const stackFrames: StackFrame[] = [
          {
            stepId: 'outerForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
          },
          {
            stepId: 'innerForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_innerForeachStep', nodeType: 'enter-foreach' }],
          },
          {
            stepId: 'deepForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_deepForeachStep', nodeType: 'enter-foreach' }],
          },
        ];
        testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
        testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
          workflowDefinition: workflow,
        } as EsWorkflowExecution);
        testContainer.workflowExecutionState.getStepExecution = jest
          .fn()
          .mockImplementation((stepExecutionId) => {
            if (stepExecutionId === 'outerForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepId: 'outerForeachStep',
                stepType: 'foreach',
                input: { foreach: JSON.stringify(outerItems) },
                state: { index: outerIdx, total: outerItems.length },
              };
            }
            if (stepExecutionId === 'innerForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepId: 'innerForeachStep',
                stepType: 'foreach',
                input: { foreach: JSON.stringify(middleItems) },
                state: { index: middleIdx, total: middleItems.length },
              };
            }
            if (stepExecutionId === 'deepForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepId: 'deepForeachStep',
                stepType: 'foreach',
                input: { foreach: JSON.stringify(innerItems) },
                state: { index: innerIdx, total: innerItems.length },
              };
            }
            return undefined;
          });
      });

      it('should populate steps for all three foreach levels', async () => {
        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.steps.outerForeachStep).toEqual(
          expect.objectContaining({
            item: outerItems[outerIdx],
            items: outerItems,
            index: outerIdx,
            total: outerItems.length,
          })
        );
        expect(context.steps.innerForeachStep).toEqual(
          expect.objectContaining({
            item: middleItems[middleIdx],
            items: middleItems,
            index: middleIdx,
            total: middleItems.length,
          })
        );
        expect(context.steps.deepForeachStep).toEqual(
          expect.objectContaining({
            item: innerItems[innerIdx],
            items: innerItems,
            index: innerIdx,
            total: innerItems.length,
          })
        );
      });

      it('should set foreach to the innermost loop context', async () => {
        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.foreach).toEqual({
          item: innerItems[innerIdx],
          items: innerItems,
          index: innerIdx,
          total: innerItems.length,
        });
      });
    });

    describe('foreach with missing or malformed input', () => {
      beforeEach(() => {
        testContainer = createTestContainer(workflow);
      });

      it('should produce empty items when foreach step input is null', async () => {
        const stackFrames: StackFrame[] = [
          {
            stepId: 'outerForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
          },
        ];
        testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
        testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
          workflowDefinition: workflow,
        } as EsWorkflowExecution);
        testContainer.workflowExecutionState.getStepExecution = jest
          .fn()
          .mockImplementation((stepExecutionId) => {
            if (stepExecutionId === 'outerForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepType: 'foreach',
                input: null,
                state: { index: 0, total: 3 },
              };
            }
            return undefined;
          });

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.foreach?.items).toEqual([]);
        expect(context.foreach?.item).toBeUndefined();
      });

      it('should produce empty items when foreach step input has no foreach key', async () => {
        const stackFrames: StackFrame[] = [
          {
            stepId: 'outerForeachStep',
            nestedScopes: [{ nodeId: 'enterForeach_outerForeachStep', nodeType: 'enter-foreach' }],
          },
        ];
        testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
        testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
          workflowDefinition: workflow,
        } as EsWorkflowExecution);
        testContainer.workflowExecutionState.getStepExecution = jest
          .fn()
          .mockImplementation((stepExecutionId) => {
            if (stepExecutionId === 'outerForeachStep_generated') {
              return {
                id: stepExecutionId,
                stepType: 'foreach',
                input: { other: 'value' },
                state: { index: 0, total: 2 },
              };
            }
            return undefined;
          });

        await testContainer.underTest.prepareContext();
        const context = testContainer.underTest.getContext();

        expect(context.foreach?.items).toEqual([]);
        expect(context.foreach?.item).toBeUndefined();
      });
    });
  });

  describe('while context', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [
        {
          name: 'poll_loop',
          type: 'while',
          condition: 'steps.poll_loop.check_status.output: "ready"',
          steps: [
            {
              name: 'check_status',
              type: 'console',
              with: { message: 'Checking...' },
            } as ConnectorStep,
          ],
        } as any,
      ],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
    });

    it('should populate while.iteration from step state', () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'poll_loop',
          nestedScopes: [{ nodeId: 'enterWhile_poll_loop', nodeType: 'enter-while' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);

      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId: string) => {
          if (stepExecutionId === 'poll_loop_generated') {
            return {
              id: stepExecutionId,
              stepId: 'poll_loop',
              stepType: 'while',
              input: { condition: 'steps.poll_loop.check_status.output: "ready"' },
              state: { iteration: 2 },
            };
          }
          return undefined;
        });

      const context = testContainer.underTest.getContext();
      expect(context.while).toEqual({ iteration: 2 });
    });

    it('should default iteration to 0 when state has no iteration', () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'poll_loop',
          nestedScopes: [{ nodeId: 'enterWhile_poll_loop', nodeType: 'enter-while' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);

      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId: string) => {
          if (stepExecutionId === 'poll_loop_generated') {
            return {
              id: stepExecutionId,
              stepId: 'poll_loop',
              stepType: 'while',
              input: { condition: 'some condition' },
              state: {},
            };
          }
          return undefined;
        });

      const context = testContainer.underTest.getContext();
      expect(context.while).toEqual({ iteration: 0 });
    });

    it('should merge iteration into steps[stepId]', () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'poll_loop',
          nestedScopes: [{ nodeId: 'enterWhile_poll_loop', nodeType: 'enter-while' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);

      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId: string) => {
          if (stepExecutionId === 'poll_loop_generated') {
            return {
              id: stepExecutionId,
              stepId: 'poll_loop',
              stepType: 'while',
              input: { condition: 'some condition' },
              state: { iteration: 3 },
            };
          }
          return undefined;
        });

      const context = testContainer.underTest.getContext();
      expect(context.steps.poll_loop).toEqual(expect.objectContaining({ iteration: 3 }));
    });

    it('should have while undefined when no while scope is active', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
      } as EsWorkflowExecution);

      const context = testContainer.underTest.getContext();
      expect(context.while).toBeUndefined();
    });

    it('should resolve nested while: while.iteration is innermost, outer accessible via steps', () => {
      const stackFrames: StackFrame[] = [
        {
          stepId: 'outer_loop',
          nestedScopes: [{ nodeId: 'enterWhile_outer_loop', nodeType: 'enter-while' }],
        },
        {
          stepId: 'inner_loop',
          nestedScopes: [{ nodeId: 'enterWhile_inner_loop', nodeType: 'enter-while' }],
        },
      ];
      testContainer = createTestContainer(workflow, { stackFrames, node: foreachNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
      } as EsWorkflowExecution);

      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((stepExecutionId: string) => {
          if (stepExecutionId === 'outer_loop_generated') {
            return {
              id: stepExecutionId,
              stepId: 'outer_loop',
              stepType: 'while',
              input: { condition: 'outer condition' },
              state: { iteration: 5 },
            };
          }
          if (stepExecutionId === 'inner_loop_generated') {
            return {
              id: stepExecutionId,
              stepId: 'inner_loop',
              stepType: 'while',
              input: { condition: 'inner condition' },
              state: { iteration: 2 },
            };
          }
          return undefined;
        });

      const context = testContainer.underTest.getContext();
      // while.iteration is the innermost (inner_loop)
      expect(context.while).toEqual({ iteration: 2 });
      expect(context.steps.outer_loop).toEqual(expect.objectContaining({ iteration: 5 }));
      expect(context.steps.inner_loop).toEqual(expect.objectContaining({ iteration: 2 }));
    });
  });

  describe('steps context', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [
        {
          name: 'firstLogStep',
          type: 'console',
          with: {
            message: 'Anything',
          },
        } as ConnectorStep,
        {
          name: 'secondLogStep',
          type: 'console',
          with: {
            message: 'Anything',
          },
        } as ConnectorStep,
        {
          name: 'thirdLogStep',
          type: 'console',
          with: {
            message: 'Anything',
          },
        } as ConnectorStep,
        {
          name: 'fourthLogStep',
          type: 'console',
          with: {
            message: 'Anything',
          },
        } as ConnectorStep,
      ],
    };
    let testContainer: ReturnType<typeof createTestContainer>;
    const stepsNode: AtomicGraphNode = {
      id: 'thirdLogStep',
      type: 'atomic',
      stepId: 'thirdLogStep',
      stepType: 'console',
      configuration: {
        message: '{{ steps.firstLogStep.output }} {{ steps.secondLogStep.output }}',
      },
    };

    beforeEach(() => {
      testContainer = createTestContainer(workflow, { node: stepsNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
      } as EsWorkflowExecution);

      const stepExecutionsById: Record<string, Record<string, unknown>> = {
        'exec-firstLogStep': {
          id: 'exec-firstLogStep',
          stepId: 'firstLogStep',
          state: { stateValue: 'first' },
          output: 'output1',
          error: null,
        },
        'exec-secondLogStep': {
          id: 'exec-secondLogStep',
          stepId: 'secondLogStep',
          state: { stateValue: 'second' },
          output: null,
          error: new Error('Error in second step'),
        },
        'exec-thirdLogStep': {
          id: 'exec-thirdLogStep',
          state: { stateValue: 'third' },
          output: 'output3',
          error: null,
        },
        'exec-fourthLogStep': {
          id: 'exec-fourthLogStep',
          state: { stateValue: 'fourth' },
          output: 'output4',
          error: null,
        },
      };
      const latestByStepId: Record<string, string> = {
        firstLogStep: 'exec-firstLogStep',
        secondLogStep: 'exec-secondLogStep',
        thirdLogStep: 'exec-thirdLogStep',
        fourthLogStep: 'exec-fourthLogStep',
      };
      testContainer.workflowExecutionState.getLatestStepExecution = jest
        .fn()
        .mockImplementation((stepId: string) => {
          const executionId = latestByStepId[stepId];
          return executionId ? stepExecutionsById[executionId] : undefined;
        });
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((executionId: string) => stepExecutionsById[executionId]);
    });

    it('should return only steps from predecessors', () => {
      const context = testContainer.underTest.getContext();
      expect(Object.keys(context.steps).sort()).toEqual(['firstLogStep', 'secondLogStep'].sort());
    });

    it('should return all steps with state values', () => {
      const context = testContainer.underTest.getContext();
      expect(context.steps).toEqual({
        firstLogStep: expect.objectContaining({
          stateValue: 'first',
        }),
        secondLogStep: expect.objectContaining({
          stateValue: 'second',
        }),
      });
    });

    it('should return all step results', async () => {
      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();
      expect(context.steps.firstLogStep).toEqual(
        expect.objectContaining({
          output: 'output1',
          error: null,
        })
      );
      expect(context.steps.secondLogStep).toEqual(
        expect.objectContaining({ output: null, error: new Error('Error in second step') })
      );
    });

    it('should cache predecessors and call getAllPredecessors only once across multiple getContext calls', () => {
      const spy = jest.spyOn(testContainer.workflowExecutionGraph, 'getAllPredecessors');

      testContainer.underTest.getContext();
      testContainer.underTest.getContext();
      testContainer.underTest.getContext();

      // Should be called exactly once (lazy getter caches the result)
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should enrich steps context with mocked data', () => {
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        scopeStack: [] as StackFrame[],
        context: {
          contextOverride: {
            steps: {
              fourthLogStep: {
                state: 'fourth',
                output: 'output4',
                error: null,
              },
            },
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      const context = testContainer.underTest.getContext();
      expect(Object.keys(context.steps).sort()).toEqual(
        ['firstLogStep', 'secondLogStep', 'fourthLogStep'].sort()
      );
      expect(context.steps.fourthLogStep).toEqual(
        expect.objectContaining({
          state: 'fourth',
          output: 'output4',
          error: null,
        })
      );
    });
  });

  describe('renderValueAccordingToContext', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {
        API_URL: 'https://api.example.com',
        TIMEOUT: 5000,
      },
      triggers: [],
      steps: [
        {
          name: 'fetchData',
          type: 'console',
          with: {
            message: 'Fetching data',
          },
        } as ConnectorStep,
        {
          name: 'processData',
          type: 'console',
          with: {
            message: 'Processing data',
          },
        } as ConnectorStep,
      ],
    };
    let testContainer: ReturnType<typeof createTestContainer>;
    const processNode: AtomicGraphNode = {
      id: 'processData',
      type: 'atomic',
      stepId: 'processData',
      stepType: 'console',
      configuration: { message: '{{ steps.fetchData.output }}' },
    };

    beforeEach(async () => {
      testContainer = createTestContainer(workflow, { node: processNode });
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        id: 'exec-123',
        workflowId: 'workflow-456',
        spaceId: 'space-789',
        scopeStack: [] as StackFrame[],
        startedAt: new Date('2023-01-01T00:00:00Z').toISOString(),
        context: {
          inputs: {
            userId: 'user-123',
            count: 10,
          },
        } as Record<string, any>,
      } as EsWorkflowExecution);

      const fetchDataExecution = {
        id: 'exec-fetchData',
        stepId: 'fetchData',
        state: { status: 'completed' },
        output: { data: ['item1', 'item2'], total: 2 },
        error: null,
      };
      testContainer.workflowExecutionState.getLatestStepExecution = jest
        .fn()
        .mockImplementation((stepId) => (stepId === 'fetchData' ? fetchDataExecution : undefined));
      testContainer.workflowExecutionState.getStepExecution = jest
        .fn()
        .mockImplementation((executionId: string) =>
          executionId === fetchDataExecution.id ? fetchDataExecution : undefined
        );
      await testContainer.underTest.prepareContext();
    });

    describe('string rendering', () => {
      it('should render a string with multiple template expressions', () => {
        testContainer.templatingEngineMock.render = jest
          .fn()
          .mockImplementation((template) => `rendered(${template})`);
        const result = testContainer.underTest.renderValueAccordingToContext(
          'Workflow {{workflow.name}} in space {{workflow.spaceId}}'
        );
        expect(result).toBe('rendered(Workflow {{workflow.name}} in space {{workflow.spaceId}})');
      });

      it('should provide rendering function with narrowed context when no step paths are referenced', () => {
        testContainer.underTest.renderValueAccordingToContext(
          'Workflow {{workflow.name}} in space {{workflow.spaceId}}'
        );
        const renderArgs = (testContainer.templatingEngineMock.render as jest.Mock).mock
          .calls[0][1];
        expect(renderArgs).toEqual(
          expect.objectContaining({
            execution: {
              id: 'exec-123',
              isTestRun: false,
              startedAt: new Date('2023-01-01T00:00:00.000Z'),
              url: 'http://localhost:5601/s/space-789/app/workflows/workflow-456?executionId=exec-123&tab=executions',
              executedBy: 'unknown',
              triggeredBy: undefined,
              usage: undefined,
            },
            workflow: {
              id: 'workflow-456',
              name: 'Test Workflow',
              enabled: true,
              spaceId: 'space-789',
            },
            kibanaUrl: 'http://localhost:5601',
            consts: {
              API_URL: 'https://api.example.com',
              TIMEOUT: 5000,
            },
            event: {
              spaceId: 'space-789',
              inputs: {
                userId: 'user-123',
                count: 10,
              },
            },
            inputs: {
              userId: 'user-123',
              count: 10,
            },
            steps: {},
          })
        );
      });

      it('should provide rendering function with only the referenced step paths', () => {
        testContainer.templatingEngineMock.extractGlobalVariableSegments = jest
          .fn()
          .mockReturnValue([['steps', 'fetchData', 'output', 'total']]);

        testContainer.underTest.renderValueAccordingToContext('{{ steps.fetchData.output.total }}');

        const renderArgs = (testContainer.templatingEngineMock.render as jest.Mock).mock
          .calls[0][1];
        expect(renderArgs.steps).toEqual({
          fetchData: {
            output: {
              total: 2,
            },
          },
        });
      });

      it('should fall back to full context when template path extraction is unsupported', () => {
        testContainer.templatingEngineMock.extractGlobalVariableSegments = jest
          .fn()
          .mockReturnValue(null);

        testContainer.underTest.renderValueAccordingToContext('{{ steps.fetchData.output.total }}');

        const renderArgs = (testContainer.templatingEngineMock.render as jest.Mock).mock
          .calls[0][1];
        expect(renderArgs.steps).toEqual({
          fetchData: {
            output: {
              data: ['item1', 'item2'],
              total: 2,
            },
            error: null,
            status: 'completed',
          },
        });
      });

      it('should provide rendering function with object having templates', () => {
        testContainer.underTest.renderValueAccordingToContext({
          str: 'Some object',
        });
        expect(testContainer.templatingEngineMock.render).toHaveBeenCalledWith(
          {
            str: 'Some object',
          },
          expect.anything()
        );
      });

      it('preserves array shape when both the collection and an indexed item are referenced', async () => {
        const fetchDataExecution = {
          id: 'exec-fetchData',
          stepId: 'fetchData',
          state: { status: 'completed' },
          output: { hits: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
          error: null,
        };
        testContainer.workflowExecutionState.getLatestStepExecution = jest
          .fn()
          .mockImplementation((stepId) =>
            stepId === 'fetchData' ? fetchDataExecution : undefined
          );
        testContainer.workflowExecutionState.getStepExecution = jest
          .fn()
          .mockImplementation((executionId: string) =>
            executionId === fetchDataExecution.id ? fetchDataExecution : undefined
          );
        testContainer.templatingEngineMock.extractGlobalVariableSegments = jest
          .fn()
          .mockReturnValue([
            ['steps', 'fetchData', 'output', 'hits'],
            ['steps', 'fetchData', 'output', 'hits', 0, 'id'],
          ]);
        await testContainer.underTest.prepareContext();

        testContainer.underTest.renderValueAccordingToContext(
          '{{ steps.fetchData.output.hits | size }} - {{ steps.fetchData.output.hits[0].id }}'
        );

        const renderArgs = (testContainer.templatingEngineMock.render as jest.Mock).mock
          .calls[0][1];
        const hits = renderArgs.steps.fetchData.output.hits;
        expect(Array.isArray(hits)).toBe(true);
        expect(hits).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
      });
    });

    describe('renderObjectAccordingToContextAsync', () => {
      it('builds the context synchronously, once for the whole object, and renders it async', async () => {
        const rendered = { first: 'rendered' };
        testContainer.templatingEngineMock.renderAsync = jest.fn().mockResolvedValue(rendered);
        const obj = { first: '{{ workflow.name }}', nested: { second: '{{ inputs.userId }}' } };

        const resultPromise = testContainer.underTest.renderObjectAccordingToContextAsync(obj);

        // Parallel branches install their scope only during the synchronous part of a step.
        expect(
          testContainer.templatingEngineMock.extractGlobalVariableSegments
        ).toHaveBeenCalledTimes(1);
        expect(
          testContainer.templatingEngineMock.extractGlobalVariableSegments
        ).toHaveBeenCalledWith(obj);
        expect(testContainer.templatingEngineMock.renderAsync).toHaveBeenCalledWith(
          obj,
          expect.any(Object)
        );
        expect(await resultPromise).toBe(rendered);
      });
    });
  });

  describe('getVariables', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow, { node: variablesNode });
    });

    it('should return empty object when no data.set steps exist', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({});
    });

    it('should return empty object when no data.set steps with output', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'running',
          output: undefined,
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'pending',
          output: null,
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({});
    });

    it('should return variables from a single completed data.set step', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            userId: '12345',
            email: 'user@example.com',
            isActive: true,
          },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        userId: '12345',
        email: 'user@example.com',
        isActive: true,
      });
    });

    it('should merge variables from multiple completed data.set steps', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            var1: 'value1',
            var2: 'value2',
          },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            var3: 'value3',
            var4: 'value4',
          },
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        var1: 'value1',
        var2: 'value2',
        var3: 'value3',
        var4: 'value4',
      });
    });

    it('should allow later steps to override variables from earlier steps', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            userId: 'user-123',
            count: 5,
          },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            count: 10, // Override count
            newVar: 'new value',
          },
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        userId: 'user-123',
        count: 10, // Should be overridden value
        newVar: 'new value',
      });
    });

    it('should filter out non-data.set steps', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'connector',
          status: 'completed',
          output: { connectorVar: 'value' },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: { dataSetVar: 'value' },
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'foreach',
          status: 'completed',
          output: { foreachVar: 'value' },
          globalExecutionIndex: 3,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        dataSetVar: 'value',
      });
    });

    it('should filter out data.set steps without output', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: { var1: 'value1' },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'failed',
          output: undefined,
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: { var3: 'value3' },
          globalExecutionIndex: 3,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        var1: 'value1',
        var3: 'value3',
      });
    });

    it('should ignore steps with array output', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: ['item1', 'item2'], // Array should be ignored
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: { validVar: 'value' },
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        validVar: 'value',
      });
    });

    it('should ignore steps with primitive output', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: 'string value',
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: 42,
          globalExecutionIndex: 2,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: true,
          globalExecutionIndex: 3,
        } as unknown as EsWorkflowStepExecution,
        {
          stepType: 'data.set',
          status: 'completed',
          output: { validVar: 'value' },
          globalExecutionIndex: 4,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        validVar: 'value',
      });
    });

    it('should handle empty object output', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {},
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({});
    });

    it('should handle nested object values in variables', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            user: {
              id: '123',
              profile: {
                name: 'John Doe',
                email: 'john@example.com',
              },
            },
            metadata: {
              timestamp: '2026-01-29',
              version: 1,
            },
          },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const variables = testContainer.underTest.getVariables();

      expect(variables).toEqual({
        user: {
          id: '123',
          profile: {
            name: 'John Doe',
            email: 'john@example.com',
          },
        },
        metadata: {
          timestamp: '2026-01-29',
          version: 1,
        },
      });
    });

    it('should be called by getContext and include variables in context', async () => {
      testContainer.workflowExecutionState.getAllStepExecutions = jest.fn().mockReturnValue([
        {
          stepType: 'data.set',
          status: 'completed',
          output: {
            contextVar1: 'value1',
            contextVar2: 'value2',
          },
          globalExecutionIndex: 1,
        } as unknown as EsWorkflowStepExecution,
      ]);

      await testContainer.underTest.prepareContext();
      const context = testContainer.underTest.getContext();

      expect(context.variables).toEqual({
        contextVar1: 'value1',
        contextVar2: 'value2',
      });
    });
  });

  describe('variables from directory', () => {
    const workflow: WorkflowYaml = {
      name: 'Directory Variables Workflow',
      version: '1',
      description: 'Reads variables via the execution directory',
      enabled: true,
      consts: {},
      triggers: [],
      steps: [
        {
          name: 'consumer',
          type: 'console',
          with: { message: '{{ variables.channel }}' },
        } as ConnectorStep,
      ],
    };

    const channelIoId = variableExecutionIoId({
      workflowExecutionId: 'exec-1',
      scope: MAIN_VARIABLE_SCOPE,
      name: 'channel',
    });
    const unusedIoId = variableExecutionIoId({
      workflowExecutionId: 'exec-1',
      scope: MAIN_VARIABLE_SCOPE,
      name: 'unused',
    });
    it('fetches only the referenced variable IO docs and builds variables from the batch', async () => {
      const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(workflow);
      const node = workflowExecutionGraph
        .getAllNodes()
        .find((candidate) => candidate.stepId === 'consumer');
      expect(node).toBeDefined();

      const stepIoService = {
        readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
          const values = new Map<string, unknown>();
          for (const ref of refs) {
            if (ref.ioId === channelIoId) {
              values.set(channelIoId, '#general');
            }
          }
          return values;
        }),
      } as unknown as StepIoService;

      const getDataSetStepExecutions = jest.fn().mockReturnValue([
        { id: 'exec-set-1', stepId: 'set_many', scopeStack: [], stepType: 'data.set' },
        { id: 'exec-set-2', stepId: 'set_more', scopeStack: [], stepType: 'data.set' },
      ]);

      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: workflow,
          scopeStack: [],
          state: {
            variables: {
              channel: channelIoId,
              unused: unusedIoId,
            },
          },
        }),
        getDataSetStepExecutions,
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(2),
        getLatestStepExecution: jest.fn().mockReturnValue(undefined),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: node as AtomicGraphNode,
        stackFrames: [],
        workflowExecutionGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext();

      expect(stepIoService.readBatch).toHaveBeenCalledWith([
        { ioId: channelIoId, contextId: `${MAIN_VARIABLE_SCOPE}:channel`, type: 'variable' },
      ]);
      expect(getDataSetStepExecutions).not.toHaveBeenCalled();
      expect(underTest.getVariables()).toEqual({ channel: '#general' });
      expect(underTest.renderValueAccordingToContext('{{ variables.channel }}')).toBe('#general');
    });

    it('loads every directory key for bare variables access', async () => {
      const bareWorkflow: WorkflowYaml = {
        ...workflow,
        steps: [
          {
            name: 'consumer',
            type: 'console',
            with: { message: '{{ variables }}' },
          } as ConnectorStep,
        ],
      };
      const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(bareWorkflow);
      const node = workflowExecutionGraph
        .getAllNodes()
        .find((candidate) => candidate.stepId === 'consumer');
      expect(node).toBeDefined();

      const stepIoService = {
        readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
          const values = new Map<string, unknown>();
          for (const ref of refs) {
            if (ref.ioId === channelIoId) {
              values.set(channelIoId, '#general');
            }
            if (ref.ioId === unusedIoId) {
              values.set(unusedIoId, true);
            }
          }
          return values;
        }),
      } as unknown as StepIoService;

      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: bareWorkflow,
          scopeStack: [],
          state: {
            variables: {
              channel: channelIoId,
              unused: unusedIoId,
            },
          },
        }),
        getDataSetStepExecutions: jest.fn().mockReturnValue([]),
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(0),
        getLatestStepExecution: jest.fn().mockReturnValue(undefined),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: node as AtomicGraphNode,
        stackFrames: [],
        workflowExecutionGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext();

      expect(stepIoService.readBatch).toHaveBeenCalledWith(
        expect.arrayContaining([
          { ioId: channelIoId, contextId: `${MAIN_VARIABLE_SCOPE}:channel`, type: 'variable' },
          { ioId: unusedIoId, contextId: `${MAIN_VARIABLE_SCOPE}:unused`, type: 'variable' },
        ])
      );
      expect(underTest.getVariables()).toEqual({ channel: '#general', unused: true });
    });

    it('on resume prefers directory variable IO over stale data.set step outputs', async () => {
      const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(workflow);
      const node = workflowExecutionGraph
        .getAllNodes()
        .find((candidate) => candidate.stepId === 'consumer');
      expect(node).toBeDefined();

      const stepIoService = {
        readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
          const values = new Map<string, unknown>();
          for (const ref of refs) {
            if (ref.ioId === channelIoId) {
              values.set(channelIoId, '#from-directory');
            }
            if (ref.ioId === executionIoId('output', 'exec-set-stale')) {
              values.set(executionIoId('output', 'exec-set-stale'), {
                channel: '#from-data-set-merge',
              });
            }
          }
          return values;
        }),
      } as unknown as StepIoService;

      const getDataSetStepExecutions = jest
        .fn()
        .mockReturnValue([
          { id: 'exec-set-stale', stepId: 'set_channel', scopeStack: [], stepType: 'data.set' },
        ]);

      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: workflow,
          scopeStack: [],
          state: {
            variables: {
              channel: channelIoId,
            },
          },
        }),
        getDataSetStepExecutions,
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(1),
        getLatestStepExecution: jest.fn().mockReturnValue(undefined),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: node as AtomicGraphNode,
        stackFrames: [],
        workflowExecutionGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext();

      expect(getDataSetStepExecutions).not.toHaveBeenCalled();
      expect(underTest.getVariables()).toEqual({ channel: '#from-directory' });
      expect(underTest.renderValueAccordingToContext('{{ variables.channel }}')).toBe(
        '#from-directory'
      );
    });

    it('falls through from branch directory to main and shadows shared keys', async () => {
      const bareWorkflow: WorkflowYaml = {
        ...workflow,
        steps: [
          {
            name: 'consumer',
            type: 'console',
            with: { message: '{{ variables }}' },
          } as ConnectorStep,
        ],
      };
      const bareGraph = WorkflowGraph.fromWorkflowDefinition(bareWorkflow);
      const bareNode = bareGraph.getAllNodes().find((candidate) => candidate.stepId === 'consumer');
      expect(bareNode).toBeDefined();

      const branchScope = 'enterParallel_fanOut:0';
      const mainChannelIoId = variableExecutionIoId({
        workflowExecutionId: 'exec-1',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'channel',
      });
      const mainOnlyIoId = variableExecutionIoId({
        workflowExecutionId: 'exec-1',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'mainOnly',
      });
      const branchChannelIoId = variableExecutionIoId({
        workflowExecutionId: 'exec-1',
        scope: branchScope,
        name: 'channel',
      });
      const branchOnlyIoId = variableExecutionIoId({
        workflowExecutionId: 'exec-1',
        scope: branchScope,
        name: 'branchOnly',
      });
      const stepIoService = {
        readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
          const values = new Map<string, unknown>();
          for (const ref of refs) {
            if (ref.ioId === branchChannelIoId) {
              values.set(branchChannelIoId, '#branch');
            }
            if (ref.ioId === mainChannelIoId) {
              values.set(mainChannelIoId, '#main');
            }
            if (ref.ioId === mainOnlyIoId) {
              values.set(mainOnlyIoId, true);
            }
            if (ref.ioId === branchOnlyIoId) {
              values.set(branchOnlyIoId, 'local');
            }
          }
          return values;
        }),
      } as unknown as StepIoService;

      const branchFrames: StackFrame[] = [
        {
          stepId: 'fanOut',
          nestedScopes: [
            {
              nodeId: 'enterParallel_fanOut',
              nodeType: 'enter-parallel',
              scopeId: '0',
            },
          ],
        },
      ];

      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: bareWorkflow,
          scopeStack: [],
          state: {
            variables: {
              channel: mainChannelIoId,
              mainOnly: mainOnlyIoId,
            },
          },
        }),
        getDataSetStepExecutions: jest.fn().mockReturnValue([]),
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(0),
        getLatestStepExecution: jest.fn().mockReturnValue({
          id: 'parallel-exec',
          stepId: 'fanOut',
          state: {
            branches: [{ index: 0, syntheticStepExecutionId: 'synthetic-0' }],
          },
        }),
        getStepExecution: jest.fn().mockImplementation((id: string) => {
          if (id === 'synthetic-0') {
            return {
              id,
              stepId: 'branch-0',
              state: {
                variables: {
                  channel: branchChannelIoId,
                  branchOnly: branchOnlyIoId,
                },
              },
            };
          }
          return undefined;
        }),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: bareNode as AtomicGraphNode,
        stackFrames: branchFrames,
        workflowExecutionGraph: bareGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext();

      expect(underTest.getVariables()).toEqual({
        channel: '#branch',
        mainOnly: true,
        branchOnly: 'local',
      });
      // Shadow uses the branch IO id; main channel doc is not fetched.
      expect(stepIoService.readBatch).toHaveBeenCalledWith(
        expect.not.arrayContaining([expect.objectContaining({ ioId: mainChannelIoId })])
      );
    });
  });

  describe('prepareContext', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'Eviction test workflow',
      enabled: true,
      triggers: [],
      steps: [
        {
          name: 'step_a',
          type: 'console',
          with: { message: 'hello' },
        } as ConnectorStep,
        {
          name: 'step_b',
          type: 'console',
          with: { message: '{{steps.step_a.output}}' },
        } as ConnectorStep,
      ],
    };
    let testContainer: ReturnType<typeof createTestContainer>;

    beforeEach(() => {
      testContainer = createTestContainer(workflow);
    });

    // prepareContext asks resolveRehydrationTargets for the ids, then fetches
    // outputs with readBatch. This node has no predecessors, so the batch is empty.
    it('fetches the resolved output refs with readBatch', async () => {
      await testContainer.underTest.prepareContext();

      // step_a has no predecessors and no scope-stack frames → empty output refs.
      expect(testContainer.stepIoService.readBatch).toHaveBeenCalledWith([]);
      expect(testContainer.stepIoService.readBatch).toHaveBeenCalledTimes(1);
    });

    it('serves the same context until the node ends', async () => {
      await testContainer.underTest.prepareContext();

      const first = testContainer.underTest.getContext();
      const second = testContainer.underTest.getContext();

      expect(second).toBe(first);

      testContainer.underTest.releaseContext();

      expect(testContainer.underTest.getContext()).not.toBe(first);
    });

    it('renders a predecessor output that readBatch returned and the LRU did not keep', async () => {
      const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(workflow);
      const node = workflowExecutionGraph
        .getAllNodes()
        .find((candidate) => candidate.stepId === 'step_b');
      expect(node).toBeDefined();

      const output = 'oversized-token';
      const stepIoService = {
        readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
          const values = new Map<string, unknown>();
          if (refs.some((ref) => ref.ioId === executionIoId('output', 'exec-step-a'))) {
            values.set(executionIoId('output', 'exec-step-a'), output);
          }
          return values;
        }),
      } as unknown as StepIoService;
      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: workflow,
          scopeStack: [],
        }),
        getDataSetStepExecutions: jest.fn().mockReturnValue([]),
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(0),
        getLatestStepExecution: jest.fn((stepId: string) =>
          stepId === 'step_a' ? { id: 'exec-step-a', stepId: 'step_a', scopeStack: [] } : undefined
        ),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: node as AtomicGraphNode,
        stackFrames: [],
        workflowExecutionGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext();

      expect(stepIoService.readBatch).toHaveBeenCalledWith([
        { ioId: executionIoId('output', 'exec-step-a'), contextId: 'step_a', type: 'output' },
      ]);
      expect(underTest.renderValueAccordingToContext('{{ steps.step_a.output }}')).toBe(output);
    });

    it('keeps narrowed variable rendering on the snapshot after an input write', async () => {
      const variableWorkflow: WorkflowYaml = {
        name: 'Test Workflow',
        version: '1',
        description: 'Variable snapshot test workflow',
        enabled: true,
        triggers: [],
        steps: [
          {
            name: 'send',
            type: 'console',
            with: { message: '{{ variables.connector_id }}' },
          } as ConnectorStep,
        ],
      };
      const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(variableWorkflow);
      const node = workflowExecutionGraph
        .getAllNodes()
        .find((candidate) => candidate.stepId === 'send');
      expect(node).toBeDefined();

      const stepIoService = {
        readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
          const values = new Map<string, unknown>();
          if (refs.some((ref) => ref.ioId === executionIoId('output', 'exec-set'))) {
            values.set(executionIoId('output', 'exec-set'), { connector_id: 'conn-123' });
          }
          return values;
        }),
      } as unknown as StepIoService;
      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: variableWorkflow,
          scopeStack: [],
        }),
        getDataSetStepExecutions: jest
          .fn()
          .mockReturnValue([{ id: 'exec-set', stepId: 'set_var', scopeStack: [] }]),
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(1),
        getLatestStepExecution: jest.fn().mockReturnValue(undefined),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: node as AtomicGraphNode,
        stackFrames: [],
        workflowExecutionGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext();

      expect(underTest.renderValueAccordingToContext('{{ variables.connector_id }}')).toBe(
        'conn-123'
      );
    });

    it('fetches a step named only by a handler condition', async () => {
      const workflowExecutionGraph = WorkflowGraph.fromWorkflowDefinition(workflow);
      const node = workflowExecutionGraph
        .getAllNodes()
        .find((candidate) => candidate.stepId === 'step_a');
      expect(node).toBeDefined();

      const stepIoService = {
        readBatch: jest.fn(async () => new Map()),
      } as unknown as StepIoService;
      const workflowExecutionState = {
        getWorkflowExecution: jest.fn().mockReturnValue({
          id: 'exec-1',
          workflowId: 'wf-1',
          spaceId: 'default',
          createdAt: '2023-01-01T00:00:00.000Z',
          startedAt: '2023-01-01T00:00:00.000Z',
          workflowDefinition: workflow,
          scopeStack: [],
        }),
        getDataSetStepExecutions: jest
          .fn()
          .mockReturnValue([{ id: 'exec-set', stepId: 'set_var', scopeStack: [] }]),
        getDataSetStepExecutionCount: jest.fn().mockReturnValue(1),
        getLatestStepExecution: jest.fn((stepId: string) =>
          stepId === 'producer' ? { id: 'exec-producer', stepId, scopeStack: [] } : undefined
        ),
        getStepExecution: jest.fn(),
        getAllStepExecutions: jest.fn().mockReturnValue([]),
      } as unknown as WorkflowExecutionState;

      const underTest = new WorkflowContextManager({
        templateEngine: new WorkflowTemplatingEngine(),
        node: node as AtomicGraphNode,
        stackFrames: [],
        workflowExecutionGraph,
        workflowExecutionState,
        stepIoService,
        esClient: {} as any,
        dependencies,
        fakeRequest: {} as KibanaRequest,
        coreStart: {} as CoreStart,
      });

      await underTest.prepareContext('{{ steps.producer.output }} == {{ variables.flag }}');

      expect(stepIoService.readBatch).toHaveBeenCalledWith(
        expect.arrayContaining([
          { ioId: executionIoId('output', 'exec-producer'), contextId: 'producer', type: 'output' },
          { ioId: executionIoId('output', 'exec-set'), contextId: 'set_var', type: 'output' },
        ])
      );
    });
  });

  describe('callKibanaApi', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      triggers: [],
      steps: [],
    };

    beforeEach(() => {
      (callKibanaApi as jest.Mock).mockReset();
    });

    it('forwards the fake request, core start, cloud setup, and workflow run id to the helper', async () => {
      const testContainer = createTestContainer(workflow);
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'workflow-run-123',
        scopeStack: [] as StackFrame[],
        workflowDefinition: workflow,
      } as unknown as EsWorkflowExecution);

      (callKibanaApi as jest.Mock).mockResolvedValue({
        status: 200,
        headers: {},
        body: { ok: true },
      });

      const result = await testContainer.underTest.callKibanaApi({
        method: 'GET',
        path: '/api/status',
      });

      expect(result).toEqual({ status: 200, headers: {}, body: { ok: true } });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
      const [deps, params] = (callKibanaApi as jest.Mock).mock.calls[0];
      expect(deps.fakeRequest).toBe(
        (testContainer.underTest as unknown as { fakeRequest: unknown }).fakeRequest
      );
      expect(deps.coreStart).toBe(
        (testContainer.underTest as unknown as { coreStart: unknown }).coreStart
      );
      expect(deps.workflowRunId).toBe('workflow-run-123');
      expect(params).toEqual({ method: 'GET', path: '/api/status' });
    });

    it('propagates errors from the helper', async () => {
      const testContainer = createTestContainer(workflow);
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'workflow-run-err',
        scopeStack: [] as StackFrame[],
        workflowDefinition: workflow,
      } as unknown as EsWorkflowExecution);

      (callKibanaApi as jest.Mock).mockRejectedValue(new Error('HTTP 403: forbidden'));

      await expect(
        testContainer.underTest.callKibanaApi({ method: 'GET', path: '/api/forbidden' })
      ).rejects.toThrow('HTTP 403: forbidden');
    });
  });
  describe('evaluateBooleanExpressionInContext', () => {
    const workflow: WorkflowYaml = {
      name: 'Test Workflow',
      version: '1',
      description: 'A test workflow',
      enabled: true,
      consts: { secret: 's3' },
      triggers: [],
      steps: [{ name: 'gate', type: 'console', with: { message: 'x' } } as ConnectorStep],
    };

    const createContainerWithGuess = (guess: string) => {
      const testContainer = createTestContainer(workflow);
      const realEngine = new WorkflowTemplatingEngine();
      testContainer.templatingEngineMock.renderCondition = (condition, context) =>
        realEngine.renderCondition(condition, context);
      testContainer.templatingEngineMock.extractGlobalVariableSegments = (value) =>
        realEngine.extractGlobalVariableSegments(value);
      testContainer.workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        workflowDefinition: workflow,
        id: 'exec-123',
        workflowId: 'workflow-456',
        spaceId: 'space-789',
        scopeStack: [] as StackFrame[],
        startedAt: new Date('2023-01-01T00:00:00Z').toISOString(),
        context: { inputs: { guess } } as Record<string, any>,
      } as EsWorkflowExecution);
      return testContainer;
    };

    beforeEach(() => {
      fakeNode.id = 'gate';
    });

    it.each([
      ['wrong', false],
      ['s3', true],
      ['wrong or consts.secret: s3', false],
      ['wrong or not consts.secret: x', false],
    ])('treats the input %p as a literal (match: %p)', (guess, expected) => {
      const { underTest } = createContainerWithGuess(guess);
      expect(
        underTest.evaluateBooleanExpressionInContext('consts.secret: {{ inputs.guess }}')
      ).toBe(expected);
    });

    it('keeps ${{ }} expressions working', () => {
      const { underTest } = createContainerWithGuess('s3');
      expect(underTest.evaluateBooleanExpressionInContext('${{ inputs.guess == "s3" }}')).toBe(
        true
      );
    });

    it('lets KQL conditions see the additional context (e.g. the error of a failed step)', () => {
      const { underTest } = createContainerWithGuess('s3');
      const error = { type: 'NetworkError', message: 'boom' };
      expect(
        underTest.evaluateBooleanExpressionInContext('error.type: NetworkError', { error })
      ).toBe(true);
      expect(underTest.evaluateBooleanExpressionInContext('error.type: Other', { error })).toBe(
        false
      );
      expect(
        underTest.evaluateBooleanExpressionInContext(
          'consts.secret: {{ inputs.guess }} and error.message: *',
          {
            error,
          }
        )
      ).toBe(true);
    });

    it('shows the interpolated value, not its internal token, in a syntax error', () => {
      const { underTest } = createContainerWithGuess('hello world');
      expect(() =>
        underTest.evaluateBooleanExpressionInContext('consts.secret: {{ inputs.guess }} owner: x')
      ).toThrow(/consts\.secret: hello world owner: x\n-+\^$/);
    });
  });
});
