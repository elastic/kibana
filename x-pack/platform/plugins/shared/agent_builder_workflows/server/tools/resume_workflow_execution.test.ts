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
      getWorkflowExecution: jest.fn().mockResolvedValue(null),
      getStepExecution: jest.fn().mockResolvedValue(null),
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

  const getSecurity = () => undefined;

  // No live user and a direct API call by default, so the legacy cases resume without a prompt.
  const mockContext = {
    spaceId: 'default',
    request: {} as KibanaRequest,
    executionMode: AgentExecutionMode.conversation,
    interactivity: { enabled: false },
    callContext: { toolCallId: 'tc-1', callSource: 'user' as const },
  };

  const buildInteractiveContext = (
    status: ConfirmationStatus = ConfirmationStatus.unprompted,
    autoApprovedApis?: Array<{ target: 'kibana'; api: string }>
  ) => ({
    ...mockContext,
    interactivity: { enabled: true, auto_approved_apis: autoApprovedApis },
    callContext: { toolCallId: 'tc-1' },
    prompts: {
      checkConfirmationStatus: jest.fn().mockReturnValue({ status }),
      askForConfirmation: jest.fn((definition) => ({
        prompt: { type: 'confirmation', ...definition },
      })),
    },
  });

  beforeEach(() => {
    jest.clearAllMocks();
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

      await tool.handler(
        { executionId: 'exec-1', input: { approved: true } },
        context as unknown as Parameters<typeof tool.handler>[1]
      );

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
        await tool.handler(
          { executionId: 'exec-1', input: { approved: true } },
          context as unknown as Parameters<typeof tool.handler>[1]
        );
        expect(context.prompts.askForConfirmation).toHaveBeenCalledWith(
          expect.objectContaining({
            id: platformCoreTools.resumeWorkflowExecution + '.tc-1.s-2',
            message: expect.stringContaining('Approve {{ steps.assess.output.message }}?'),
          })
        );
        context.prompts.checkConfirmationStatus.mockReturnValue({
          status: ConfirmationStatus.accepted,
        });
        await tool.handler(
          { executionId: 'exec-1', input: { approved: true } },
          context as unknown as Parameters<typeof tool.handler>[1]
        );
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
        });
        wm.management.getStepExecution.mockResolvedValue({ input: { message: 'Saved approval' } });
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
        await tool.handler(
          { executionId: 'exec-1', input: { approved: true } },
          context as unknown as Parameters<typeof tool.handler>[1]
        );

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
              platformCoreTools.resumeWorkflowExecution + (canReadManaged ? '.tc-1.s-1' : '.tc-1'),
            message: expect.stringContaining(
              canReadManaged ? 'Saved approval' : '**The agent will send:**'
            ),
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
          expect(prompt.message).not.toContain('{{ steps.assess.output.message }}');
          expect(wm.management.getStepExecution).not.toHaveBeenCalled();
        }
        context.prompts.checkConfirmationStatus.mockReturnValue({
          status: ConfirmationStatus.accepted,
        });
        await tool.handler(
          { executionId: 'exec-1', input: { approved: true } },
          context as unknown as Parameters<typeof tool.handler>[1]
        );
        expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
          'exec-1',
          'default',
          { approved: true },
          context.request,
          { channel: 'agent_builder', stepExecutionId: canReadManaged ? 's-1' : undefined }
        );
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
      wm.management.getWorkflowExecution.mockResolvedValue(createWaitingExecution('s-2'));
      const context = buildInteractiveContext(ConfirmationStatus.accepted);

      await tool.handler({ executionId: 'exec-1', input: { approved: true } }, context as any);

      // A different paused step gives a different id, so an earlier answer does not apply.
      expect(context.prompts.checkConfirmationStatus).toHaveBeenCalledWith(
        `${platformCoreTools.resumeWorkflowExecution}.tc-1.s-2`
      );
      expect(wm.management.resumeWorkflowExecution).toHaveBeenCalledWith(
        'exec-1',
        'default',
        { approved: true },
        context.request,
        { channel: 'agent_builder', stepExecutionId: 's-2' }
      );
      expect(wm.management.getWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(wm.management.getWorkflowExecution).toHaveBeenCalledWith('exec-1', 'default', {
        includeOutput: true,
        request: context.request,
      });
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
  describe('with no live user', () => {
    const agentContext = (autoApprovedApis?: Array<{ target: 'kibana'; api: string }>) => ({
      ...mockContext,
      interactivity: { enabled: false, auto_approved_apis: autoApprovedApis },
      callContext: { toolCallId: 'tc-1', callSource: 'agent' as const },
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
