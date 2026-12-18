/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { ExecutionStatus, WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import { AgentExecutionMode, platformCoreTools } from '@kbn/agent-builder-common';
import { ConfirmationStatus } from '@kbn/agent-builder-common/agents/prompts';
import { resumeWorkflowExecutionTool } from './resume_workflow_execution';

jest.mock('@kbn/agent-builder-tools-base/workflows', () => ({
  ...jest.requireActual('@kbn/agent-builder-tools-base/workflows'),
  getExecutionState: jest.fn(),
}));

const { getExecutionState } = jest.requireMock('@kbn/agent-builder-tools-base/workflows');

describe('resumeWorkflowExecutionTool', () => {
  const createWorkflowsManagement = () => ({
    management: {
      resumeWorkflowExecution: jest.fn().mockResolvedValue(undefined),
      getWorkflowExecution: jest.fn(),
      getStepExecution: jest.fn(),
    },
  });

  const createWaitingExecution = (stepExecutionId = 's-1') => ({
    id: 'exec-1',
    status: ExecutionStatus.WAITING_FOR_INPUT,
    startedAt: '2026-01-01T00:00:00Z',
    workflowDefinition: {
      name: 'Approval workflow',
      steps: [
        {
          name: 'approval',
          type: 'waitForApproval',
          with: { message: 'Approve {{ steps.assess.output.message }}?' },
        },
      ],
    },
    stepExecutions: [
      { id: stepExecutionId, stepId: 'approval', status: ExecutionStatus.WAITING_FOR_INPUT },
    ],
  });

  const savedExecution = (type = 'waitForApproval', stepExecutionId = 's-1') => ({
    id: 'exec-1',
    status: ExecutionStatus.WAITING_FOR_INPUT,
    workflowDefinition: {
      name: 'Approval',
      steps: [
        {
          name: 'approval',
          type,
          with: {
            message: 'Approve the purge?',
            approveLabel: '{{ inputs.approveLabel }}',
            rejectLabel: '{{ inputs.rejectLabel }}',
            schema: { type: 'object', properties: { approved: { type: 'boolean' } } },
          },
        },
      ],
    },
    stepExecutions: [
      { id: stepExecutionId, stepId: 'approval', status: ExecutionStatus.WAITING_FOR_INPUT },
    ],
  });

  const decisionFixture = () => {
    const wm = createWorkflowsManagement();
    wm.management.getWorkflowExecution.mockResolvedValue(savedExecution());
    wm.management.getStepExecution.mockResolvedValue({
      id: 's-1',
      stepId: 'approval',
      input: { approveLabel: 'Approve purge', rejectLabel: 'Reject purge' },
    });
    const tool = resumeWorkflowExecutionTool({
      workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
      getSecurity,
    });
    return { wm, tool };
  };

  const getSecurity = () => undefined;
  // No live user and a direct API call by default, so the legacy cases resume without a prompt.
  const mockContext = {
    esClient: {} as ToolHandlerContext['esClient'],
    savedObjectsClient: {} as ToolHandlerContext['savedObjectsClient'],
    modelProvider: {} as ToolHandlerContext['modelProvider'],
    toolProvider: {} as ToolHandlerContext['toolProvider'],
    runner: {} as ToolHandlerContext['runner'],
    resultStore: {} as ToolHandlerContext['resultStore'],
    skillsStore: {} as ToolHandlerContext['skillsStore'],
    skillLoads: {} as ToolHandlerContext['skillLoads'],
    events: {} as ToolHandlerContext['events'],
    logger: {} as ToolHandlerContext['logger'],
    stateManager: {} as ToolHandlerContext['stateManager'],
    attachments: {} as ToolHandlerContext['attachments'],
    skills: {} as ToolHandlerContext['skills'],
    toolManager: {} as ToolHandlerContext['toolManager'],
    toolScope: {} as ToolHandlerContext['toolScope'],
    runContext: {} as ToolHandlerContext['runContext'],
    experimentalFeatures: {} as ToolHandlerContext['experimentalFeatures'],
    spaceId: 'default',
    request: {} as KibanaRequest,
    executionMode: AgentExecutionMode.conversation,
    interactivity: { enabled: false },
    callContext: {
      toolId: platformCoreTools.resumeWorkflowExecution,
      toolCallId: 'tc-1',
      callSource: 'user' as const,
    },
  };

  const buildInteractiveContext = (
    status: ConfirmationStatus = ConfirmationStatus.unprompted,
    autoApprovedApis?: Array<{ target: 'kibana'; api: string }>
  ) => ({
    ...mockContext,
    interactivity: { enabled: true, auto_approved_apis: autoApprovedApis },
    callContext: {
      toolId: platformCoreTools.resumeWorkflowExecution,
      toolCallId: 'tc-1',
      callSource: 'agent' as const,
    },
    prompts: {
      checkConfirmationStatus: jest.fn().mockReturnValue({ status }),
      checkAuthorizationStatus: jest.fn(),
      askForAuthorization: jest.fn(),
      askForConfirmation: jest.fn((definition) => ({
        prompt: { type: 'confirmation' as const, ...definition },
      })),
    },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    getExecutionState.mockReset();
  });

  it('should have the correct tool id', () => {
    const tool = resumeWorkflowExecutionTool({
      workflowsManagement: createWorkflowsManagement() as any,
      getSecurity,
    });
    expect(tool.id).toBe(platformCoreTools.resumeWorkflowExecution);
  });

  it.each([false, true])(
    'does not expose execution data without readExecution (execute allowed=%s)',
    async (canExecute) => {
      const wm = createWorkflowsManagement();
      const atSpace = jest.fn(async (_spaceId, { kibana }: { kibana: string[] }) => ({
        hasAllRequested: canExecute && !kibana.includes('api:workflowsManagement:readExecution'),
      }));
      const security = {
        authz: {
          actions: { api: { get: (action: string) => `api:${action}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpace }),
        },
      } as unknown as SecurityPluginStart;
      const tool = resumeWorkflowExecutionTool({
        workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
        getSecurity: () => security,
      });

      const result = await tool.handler(
        { executionId: 'exec-1', input: {} },
        mockContext as Parameters<typeof tool.handler>[1]
      );

      expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(mockContext.request);
      expect(atSpace).toHaveBeenCalledWith('default', {
        kibana: ['api:workflowsManagement:execute'],
      });
      expect(getExecutionState).not.toHaveBeenCalled();
      expect(wm.management.getWorkflowExecution).not.toHaveBeenCalled();
      expect(wm.management.getStepExecution).not.toHaveBeenCalled();
      if (canExecute) {
        expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({
          results: [
            {
              type: 'other',
              data: {
                resumed: true,
                execution: { execution_id: 'exec-1', status: 'unknown' },
              },
            },
          ],
        });
      } else {
        expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
        expect(result).toMatchObject({ results: [{ type: 'error' }] });
      }
    }
  );

  it('should call resumeWorkflowExecution with correct params', async () => {
    const wm = createWorkflowsManagement();
    const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });

    getExecutionState.mockResolvedValue({
      execution_id: 'exec-1',
      status: ExecutionStatus.RUNNING,
    });

    await tool.handler({ executionId: 'exec-1', input: { approved: true } }, mockContext as any);

    expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
      'exec-1',
      'default',
      { approved: true },
      mockContext.request,
      { channel: 'agent_builder' }
    );
    expect(getExecutionState).toHaveBeenCalledWith({
      executionId: 'exec-1',
      spaceId: 'default',
      workflowApi: wm.management,
      request: mockContext.request,
      canReadManagedExecution: expect.any(Function),
    });
  });

  it.each([
    [false, { execution_id: 'exec-1', status: 'unknown' }],
    [true, { execution_id: 'exec-1', status: ExecutionStatus.RUNNING, workflow_id: 'managed' }],
  ])(
    'acknowledges the resume of a managed execution and shows its state only with managed:readExecution (allowed=%s)',
    async (canReadManaged, expectedExecution) => {
      const wm = createWorkflowsManagement();
      const atSpace = jest.fn(async (_spaceId, { kibana }: { kibana: string[] }) => ({
        hasAllRequested:
          canReadManaged || !kibana.includes('api:workflowsManagement:managed:readExecution'),
      }));
      const security = {
        authz: {
          actions: { api: { get: (action: string) => `api:${action}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpace }),
        },
      } as unknown as SecurityPluginStart;
      // Acts like a managed execution: the state is returned only when the managed check passes.
      getExecutionState.mockImplementation(
        async ({ canReadManagedExecution }: { canReadManagedExecution: () => Promise<boolean> }) =>
          (await canReadManagedExecution())
            ? { execution_id: 'exec-1', status: ExecutionStatus.RUNNING, workflow_id: 'managed' }
            : null
      );
      const tool = resumeWorkflowExecutionTool({
        workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
        getSecurity: () => security,
      });

      const result = await tool.handler(
        { executionId: 'exec-1', input: {} },
        mockContext as Parameters<typeof tool.handler>[1]
      );

      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        results: [
          expect.objectContaining({
            type: 'other',
            data: { resumed: true, execution: expectedExecution },
          }),
        ],
      });
    }
  );

  it('should return resumed state on success', async () => {
    const wm = createWorkflowsManagement();
    const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });

    const executionState = {
      execution_id: 'exec-1',
      status: ExecutionStatus.COMPLETED,
      output: { result: 'done' },
    };
    getExecutionState.mockResolvedValue(executionState);

    const result = await tool.handler(
      { executionId: 'exec-1', input: { approved: true } },
      mockContext as any
    );

    expect(result).toEqual({
      results: [
        {
          type: 'other',
          data: {
            resumed: true,
            execution: executionState,
          },
        },
      ],
    });
  });

  it('should return error result when resume fails', async () => {
    const wm = createWorkflowsManagement();
    wm.management.resumeWorkflowExecution.mockRejectedValue(
      new Error('Execution not in WAITING_FOR_INPUT status')
    );
    const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });

    const result = await tool.handler({ executionId: 'exec-1', input: {} }, mockContext as any);

    expect(result).toEqual({
      results: [
        {
          type: 'error',
          data: {
            message:
              'Failed to resume workflow execution: Execution not in WAITING_FOR_INPUT status',
          },
        },
      ],
    });
  });

  it('should return resumed: true with fallback when state fetch throws after a successful resume', async () => {
    const wm = createWorkflowsManagement();
    const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });
    getExecutionState.mockRejectedValue(new Error('timeout'));

    const result = await tool.handler(
      { executionId: 'exec-1', input: { approved: true } },
      mockContext as any
    );
    // Resume succeeded — must not surface an error that would cause the LLM to retry.
    expect(result).toEqual({
      results: [
        {
          type: 'other',
          data: {
            resumed: true,
            execution: { execution_id: 'exec-1', status: 'unknown' },
          },
        },
      ],
    });
  });

  it('should handle null execution state after resume', async () => {
    const wm = createWorkflowsManagement();
    const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });
    getExecutionState.mockResolvedValue(null);

    const result = await tool.handler(
      { executionId: 'exec-1', input: { val: 1 } },
      mockContext as any
    );

    expect(result).toEqual({
      results: [
        {
          type: 'other',
          data: {
            resumed: true,
            execution: { execution_id: 'exec-1', status: 'unknown' },
          },
        },
      ],
    });
  });

  describe('confirmation', () => {
    it('keeps definition text and skips the saved message read for waitForInput', async () => {
      const wm = createWorkflowsManagement();
      const execution = createWaitingExecution();
      execution.workflowDefinition.steps[0].type = 'waitForInput';
      wm.management.getWorkflowExecution.mockResolvedValue(execution);
      wm.management.getStepExecution.mockResolvedValue({
        input: { message: 'Saved input message' },
      });
      const tool = resumeWorkflowExecutionTool({
        workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
        getSecurity,
      });
      const context = buildInteractiveContext();

      await tool.handler(
        { executionId: 'exec-1', input: { approved: true } },
        context as unknown as Parameters<typeof tool.handler>[1]
      );

      expect(context.prompts.askForConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(
            '**The workflow asks:** Approve {{ steps.assess.output.message }}?'
          ),
        })
      );
      const prompt = context.prompts.askForConfirmation.mock.calls[0][0];
      expect(prompt.message).toContain('"approved": true');
      expect(prompt.message).not.toContain('Saved input message');
      expect(wm.management.getStepExecution).not.toHaveBeenCalled();
      expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('shows a saved table-first approval message without an opt-in in its own block and keeps the input preview', async () => {
      const wm = createWorkflowsManagement();
      wm.management.getWorkflowExecution.mockResolvedValue(createWaitingExecution());
      const message =
        '| Setting | From | To |\n| --- | --- | --- |\n| Protection | detect | prevent |';
      wm.management.getStepExecution.mockResolvedValue({ input: { message } });
      const tool = resumeWorkflowExecutionTool({
        workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
        getSecurity,
      });
      const context = buildInteractiveContext();

      await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);

      expect(context.prompts.askForConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(`**The workflow asks:** \n\n${message}`),
        })
      );
      const prompt = context.prompts.askForConfirmation.mock.calls[0][0];
      expect(prompt.message).toContain('**The agent will send:**');
      expect(prompt.message).toContain('"approved": true');
      expect(prompt.message).not.toContain('{{ steps.assess.output.message }}');
      expect(wm.management.getStepExecution).toHaveBeenCalledTimes(1);
      expect(wm.management.getStepExecution).toHaveBeenCalledWith(
        { executionId: 'exec-1', id: 's-1' },
        'default',
        context.request
      );
      expect(wm.management.getWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it.each([
      ['read failure', () => Promise.reject(new Error('read failed'))],
      ['missing step', () => Promise.resolve(null)],
      ['missing message', () => Promise.resolve({ input: {} })],
    ] as const)(
      'keeps definition text and the paused binding after %s',
      async (_name, readStep) => {
        const wm = createWorkflowsManagement();
        wm.management.getWorkflowExecution.mockResolvedValue(createWaitingExecution('s-2'));
        wm.management.getStepExecution.mockImplementation(readStep);
        const tool = resumeWorkflowExecutionTool({
          workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
          getSecurity,
        });
        const context = buildInteractiveContext();
        await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);
        expect(context.prompts.askForConfirmation).toHaveBeenCalledWith(
          expect.objectContaining({
            id: platformCoreTools.resumeWorkflowExecution + '.tc-1.s-2.legacy',
            message: expect.stringContaining('Approve {{ steps.assess.output.message }}?'),
          })
        );
        context.prompts.checkConfirmationStatus.mockReturnValue({
          status: ConfirmationStatus.accepted,
        });
        await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);
        expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
          'exec-1',
          'default',
          { approved: true },
          context.request,
          { channel: 'agent_builder', stepExecutionId: 's-2' }
        );
        expect(wm.management.getStepExecution).toHaveBeenCalledTimes(2);
      }
    );

    it.each([false, true])(
      'reads managed saved approval data only with managed execution read access (%s)',
      async (canReadManaged) => {
        const wm = createWorkflowsManagement();
        wm.management.getWorkflowExecution.mockResolvedValue({
          ...createWaitingExecution(),
          managed: true,
          workflowDefinition: {
            steps: [
              {
                name: 'approval',
                type: 'waitForApproval',
                with: {
                  message: 'Definition approval',
                },
              },
            ],
          },
        });
        wm.management.getStepExecution.mockResolvedValue({
          input: { message: 'Saved approval', approveLabel: 'Apply', rejectLabel: 'Reject' },
        });
        const atSpace = jest.fn(async (_spaceId, { kibana }: { kibana: string[] }) => ({
          hasAllRequested:
            canReadManaged || !kibana.includes('api:workflowsManagement:managed:readExecution'),
        }));
        const security = {
          authz: {
            actions: { api: { get: (action: string) => 'api:' + action } },
            checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpace }),
          },
        } as unknown as SecurityPluginStart;
        const tool = resumeWorkflowExecutionTool({
          workflowsManagement: wm as unknown as WorkflowsServerPluginSetup,
          getSecurity: () => security,
        });
        const context = buildInteractiveContext();
        await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);

        expect(atSpace).toHaveBeenCalledWith('default', {
          kibana: WorkflowsManagementOperationPrivileges.readManagedExecution.map(
            (action) => 'api:' + action
          ),
        });
        expect(
          atSpace.mock.calls.filter(([, { kibana }]) =>
            kibana.includes('api:workflowsManagement:managed:readExecution')
          )
        ).toHaveLength(1);
        expect(context.prompts.askForConfirmation).toHaveBeenCalledWith(
          expect.objectContaining({
            id:
              platformCoreTools.resumeWorkflowExecution +
              (canReadManaged ? '.tc-1.s-1.decision' : '.tc-1.legacy'),
            message: expect.stringContaining(
              canReadManaged ? 'Saved approval' : '**The agent will send:**'
            ),
            confirm_text: canReadManaged ? 'Apply' : 'Resume',
            cancel_text: canReadManaged ? 'Reject' : 'Cancel',
          })
        );
        if (canReadManaged) {
          expect(wm.management.getStepExecution).toHaveBeenCalledWith(
            { executionId: 'exec-1', id: 's-1' },
            'default',
            context.request
          );
        } else {
          const prompt = context.prompts.askForConfirmation.mock.calls[0][0];
          expect(prompt.message).not.toContain('Saved approval');
          expect(prompt.message).not.toContain('Definition approval');
          expect(wm.management.getStepExecution).not.toHaveBeenCalled();
        }
        context.prompts.checkConfirmationStatus.mockReturnValue({
          status: ConfirmationStatus.rejected,
        });
        await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);
        if (canReadManaged) {
          expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledTimes(1);
          expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
            'exec-1',
            'default',
            { approved: false },
            context.request,
            { channel: 'agent_builder', stepExecutionId: 's-1' }
          );
        } else {
          expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
        }
      }
    );

    it('resumes after the user accepts', async () => {
      const wm = createWorkflowsManagement();
      const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });
      getExecutionState.mockResolvedValue(null);

      await tool.handler(
        { executionId: 'exec-1', input: { approved: true } },
        buildInteractiveContext(ConfirmationStatus.accepted) as any
      );

      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalled();
    });

    it('binds the answer to the paused step and resumes that step', async () => {
      const wm = createWorkflowsManagement();
      const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });
      wm.management.getWorkflowExecution.mockResolvedValue(
        savedExecution('waitForApproval', 's-2')
      );
      const context = buildInteractiveContext(ConfirmationStatus.accepted);

      await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context as any);
      // A different paused step gives a different id, so an earlier answer does not apply.
      expect(context.prompts.checkConfirmationStatus).toHaveBeenCalledWith(
        `${platformCoreTools.resumeWorkflowExecution}.tc-1.s-2.legacy`
      );
      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
        'exec-1',
        'default',
        { approved: true },
        context.request,
        { channel: 'agent_builder', stepExecutionId: 's-2' }
      );
      expect(wm.management.getWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(getExecutionState).toHaveBeenCalledTimes(1);
    });

    it('does not resume after the user declines', async () => {
      const wm = createWorkflowsManagement();
      const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });

      const result = (await tool.handler(
        { executionId: 'exec-1', input: { approved: true } },
        buildInteractiveContext(ConfirmationStatus.rejected) as any
      )) as any;

      expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
      expect(result.results[0].type).toBe('error');
    });

    it('skips the prompt when the run pre-approved the execute_api selector', async () => {
      const wm = createWorkflowsManagement();
      const tool = resumeWorkflowExecutionTool({ workflowsManagement: wm as any, getSecurity });
      getExecutionState.mockResolvedValue(null);
      const context = buildInteractiveContext(ConfirmationStatus.unprompted, [
        { target: 'kibana', api: 'workflows.post-workflows-executions-executionid-resume' },
      ]);

      await tool.handler({ executionId: 'exec-1', input: {} }, context as any);

      expect(context.prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalled();
    });
  });
  describe('approval decision cards', () => {
    it.each([true, false])(
      'shares the saved-step read and preserves rendered content when labels are readable=%s',
      async (readableLabels) => {
        const { wm, tool } = decisionFixture();
        wm.management.getStepExecution.mockResolvedValue({
          input: {
            message: 'Rendered change table',
            ...(readableLabels && { approveLabel: 'Apply', rejectLabel: 'Reject' }),
          },
        });
        const context = buildInteractiveContext();
        await tool.handler({ executionId: 'exec-1', input: { approved: false } }, context);
        expect(wm.management.getWorkflowExecution).toHaveBeenCalledTimes(1);
        expect(wm.management.getStepExecution).toHaveBeenCalledTimes(1);
        const prompt = context.prompts.askForConfirmation.mock.calls[0][0];
        expect(prompt.message).toContain('Rendered change table');
        expect(prompt.message.includes('**The agent will send:**')).toBe(!readableLabels);
        expect(prompt.confirm_text).toBe(readableLabels ? 'Apply' : 'Resume');
        expect(prompt.cancel_text).toBe(readableLabels ? 'Reject' : 'Cancel');
        expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
      }
    );
    it.each([ConfirmationStatus.accepted, ConfirmationStatus.rejected])(
      'uses saved labels by default and submits only the matching button decision (%s)',
      async (status) => {
        const { wm, tool } = decisionFixture();
        const approved = status === ConfirmationStatus.accepted;
        const execution = {
          execution_id: 'exec-1',
          status: ExecutionStatus.WAITING_FOR_INPUT,
        };
        getExecutionState.mockResolvedValue(execution);
        const input = { approved: !approved, extra: 'agent value' };
        const context = buildInteractiveContext();
        const promptResult = await tool.handler({ executionId: 'exec-1', input }, context);
        expect(promptResult).toMatchObject({
          prompt: {
            id: platformCoreTools.resumeWorkflowExecution + '.tc-1.s-1.decision',
            message: 'Approve the purge?',
            confirm_text: 'Approve purge',
            cancel_text: 'Reject purge',
          },
        });
        expect(wm.management.getWorkflowExecution).toHaveBeenCalledWith('exec-1', 'default', {
          includeOutput: true,
          request: context.request,
        });
        expect(wm.management.getStepExecution).toHaveBeenCalledWith(
          { executionId: 'exec-1', id: 's-1' },
          'default',
          context.request
        );
        expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
        context.prompts.checkConfirmationStatus.mockReturnValue({ status });
        const result = await tool.handler({ executionId: 'exec-1', input }, context);
        expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledTimes(1);
        expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
          'exec-1',
          'default',
          { approved },
          context.request,
          { channel: 'agent_builder', stepExecutionId: 's-1' }
        );
        expect(result).toEqual({
          results: [{ type: 'other', data: { resumed: true, approved, execution } }],
        });
        expect(wm.management.getWorkflowExecution).toHaveBeenCalledTimes(2);
        expect(wm.management.getStepExecution).toHaveBeenCalledTimes(2);
      }
    );

    it('preserves legacy input, buttons and decline for waitForInput', async () => {
      const { wm, tool } = decisionFixture();
      wm.management.getWorkflowExecution.mockResolvedValue(savedExecution('waitForInput'));
      const context = buildInteractiveContext();
      const input = { approved: true, extra: 'legacy' };
      expect(await tool.handler({ executionId: 'exec-1', input }, context)).toMatchObject({
        prompt: {
          confirm_text: 'Resume',
          cancel_text: 'Cancel',
          message: expect.stringContaining('"extra": "legacy"'),
        },
      });
      expect(wm.management.getStepExecution).not.toHaveBeenCalled();
      context.prompts.checkConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.rejected,
      });
      expect(await tool.handler({ executionId: 'exec-1', input }, context)).toMatchObject({
        results: [{ type: 'error' }],
      });
      expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
      context.prompts.checkConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.accepted,
      });
      await tool.handler({ executionId: 'exec-1', input }, context);
      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
        'exec-1',
        'default',
        input,
        context.request,
        { channel: 'agent_builder', stepExecutionId: 's-1' }
      );
    });

    it.each(['preapproved live', 'direct', 'unapproved agent'])(
      'preserves %s behavior with an approval definition',
      async (mode) => {
        const { wm, tool } = decisionFixture();
        const context = {
          ...buildInteractiveContext(ConfirmationStatus.rejected),
          interactivity: {
            enabled: mode === 'preapproved live',
            auto_approved_apis: mode.startsWith('preapproved')
              ? [{ target: 'kibana' as const, api: 'workflows.*' }]
              : undefined,
          },
          callContext: {
            toolId: platformCoreTools.resumeWorkflowExecution,
            toolCallId: 'tc-1',
            callSource: mode === 'direct' ? ('user' as const) : ('agent' as const),
          },
        };
        const input = { approved: false, extra: 'original' };
        const result = await tool.handler({ executionId: 'exec-1', input }, context);
        expect(wm.management.getStepExecution).toHaveBeenCalledTimes(1);
        expect(context.prompts.checkConfirmationStatus).not.toHaveBeenCalled();
        if (mode === 'unapproved agent') {
          expect(result).toMatchObject({ results: [{ type: 'error' }] });
          expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
        } else {
          expect(context.prompts.askForConfirmation).not.toHaveBeenCalled();
          expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledTimes(1);
          expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
            'exec-1',
            'default',
            input,
            context.request,
            { channel: 'agent_builder', stepExecutionId: 's-1' }
          );
        }
      }
    );

    it('uses the legacy card and no-known-ID resume when the saved definition read fails', async () => {
      const { wm, tool } = decisionFixture();
      wm.management.getWorkflowExecution.mockRejectedValue(new Error('unreadable definition'));
      const context = buildInteractiveContext();
      const input = { approved: true, extra: 'original' };
      expect(await tool.handler({ executionId: 'exec-1', input }, context)).toMatchObject({
        prompt: {
          id: platformCoreTools.resumeWorkflowExecution + '.tc-1.legacy',
          confirm_text: 'Resume',
          cancel_text: 'Cancel',
          message: expect.stringContaining('"extra": "original"'),
        },
      });
      expect(wm.management.getStepExecution).not.toHaveBeenCalled();
      context.prompts.checkConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.rejected,
      });
      expect(await tool.handler({ executionId: 'exec-1', input }, context)).toMatchObject({
        results: [{ type: 'error' }],
      });
      expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
      context.prompts.checkConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.accepted,
      });
      await tool.handler({ executionId: 'exec-1', input }, context);
      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
        'exec-1',
        'default',
        input,
        context.request,
        {
          channel: 'agent_builder',
          stepExecutionId: undefined,
        }
      );
    });

    it.each(['null step', 'failed step', 'missing approve', 'invalid reject'])(
      'falls back completely when approval context has %s',
      async (failure) => {
        const { wm, tool } = decisionFixture();
        if (failure === 'null step') {
          wm.management.getStepExecution.mockResolvedValue(null);
        } else if (failure === 'failed step') {
          wm.management.getStepExecution.mockRejectedValue(new Error('unreadable'));
        } else {
          wm.management.getStepExecution.mockResolvedValue({
            id: 's-1',
            stepId: 'approval',
            input:
              failure === 'missing approve'
                ? { rejectLabel: 'Reject' }
                : { approveLabel: 'Approve', rejectLabel: false },
          });
        }
        const context = buildInteractiveContext();
        const input = { approved: true };
        expect(await tool.handler({ executionId: 'exec-1', input }, context)).toMatchObject({
          prompt: {
            id: platformCoreTools.resumeWorkflowExecution + '.tc-1.s-1.legacy',
            confirm_text: 'Resume',
            cancel_text: 'Cancel',
            message: expect.stringContaining('"approved": true'),
          },
        });
        context.prompts.checkConfirmationStatus.mockReturnValue({
          status: ConfirmationStatus.rejected,
        });
        expect(await tool.handler({ executionId: 'exec-1', input }, context)).toMatchObject({
          results: [{ type: 'error' }],
        });
        expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
        context.prompts.checkConfirmationStatus.mockReturnValue({
          status: ConfirmationStatus.accepted,
        });
        await tool.handler({ executionId: 'exec-1', input }, context);
        expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
          'exec-1',
          'default',
          input,
          context.request,
          { channel: 'agent_builder', stepExecutionId: 's-1' }
        );
      }
    );

    it.each([
      [false, ConfirmationStatus.accepted],
      [false, ConfirmationStatus.rejected],
      [true, ConfirmationStatus.accepted],
      [true, ConfirmationStatus.rejected],
    ])('re-prompts when mode changes from decision=%s after %s', async (firstDecision, answer) => {
      const { wm, tool } = decisionFixture();
      wm.management.getStepExecution.mockResolvedValue(
        firstDecision
          ? {
              id: 's-1',
              stepId: 'approval',
              input: { approveLabel: 'Approve', rejectLabel: 'Reject' },
            }
          : null
      );
      const context = buildInteractiveContext();
      await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);
      const firstId = context.prompts.askForConfirmation.mock.calls[0][0].id;
      context.prompts.checkConfirmationStatus.mockImplementation((id: string) => ({
        status: id === firstId ? answer : ConfirmationStatus.unprompted,
      }));
      wm.management.getStepExecution.mockResolvedValue(
        firstDecision
          ? null
          : {
              id: 's-1',
              stepId: 'approval',
              input: { approveLabel: 'Approve', rejectLabel: 'Reject' },
            }
      );
      await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context);
      const secondId = context.prompts.askForConfirmation.mock.calls[1][0].id;
      expect(secondId).toBe(
        platformCoreTools.resumeWorkflowExecution +
          '.tc-1.s-1.' +
          (firstDecision ? 'legacy' : 'decision')
      );
      expect(secondId).not.toBe(firstId);
      expect(wm.management.resumeWorkflowExecution).not.toHaveBeenCalled();
    });
  });
  describe('with no live user', () => {
    const agentContext = (autoApprovedApis?: Array<{ target: 'kibana'; api: string }>) => ({
      ...mockContext,
      interactivity: { enabled: false, auto_approved_apis: autoApprovedApis },
      callContext: {
        toolId: platformCoreTools.resumeWorkflowExecution,
        toolCallId: 'tc-1',
        callSource: 'agent' as const,
      },
      prompts: { checkConfirmationStatus: jest.fn(), askForConfirmation: jest.fn() },
    });

    it('refuses an agent call that the run did not pre-approve', async () => {
      const workflowsManagement = createWorkflowsManagement();
      const tool = resumeWorkflowExecutionTool({ workflowsManagement, getSecurity } as any);

      const result = (await tool.handler(
        { executionId: 'exec-1', input: { approved: true } } as never,
        agentContext() as never
      )) as any;

      expect(workflowsManagement.management.resumeWorkflowExecution).not.toHaveBeenCalled();
      expect(result.results[0].type).toBe('error');
      expect(JSON.stringify(result.results[0])).toContain('approvals.auto_approved_apis');
    });

    it('resumes an agent call when the run pre-approved workflows.*', async () => {
      const workflowsManagement = createWorkflowsManagement();
      const tool = resumeWorkflowExecutionTool({ workflowsManagement, getSecurity } as any);

      await tool.handler(
        { executionId: 'exec-1', input: { approved: true } } as never,
        agentContext([{ target: 'kibana', api: 'workflows.*' }]) as never
      );

      expect(workflowsManagement.management.resumeWorkflowExecution).toHaveBeenCalled();
    });
  });
});
