/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { executeWorkflow } from '@kbn/agent-builder-tools-base/workflows';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import { ExecutionStatus } from '@kbn/workflows';
import { WORKFLOW_YAML_ATTACHMENT_TYPE } from '@kbn/workflows/common/constants';
import { AgentExecutionMode, NON_INTERACTIVE_DECLINED_REASON } from '@kbn/agent-builder-common';
import { ConfirmationStatus } from '@kbn/agent-builder-common/agents/prompts';
import type { ToolHandlerContext } from '@kbn/agent-builder-server';

type ToolCallSource = ToolHandlerContext['callContext']['callSource'];
import { loggerMock } from '@kbn/logging-mocks';
import { executeWorkflowTool as createExecuteWorkflowTool } from './execute_workflow';

const getActions = () => ({}) as ActionsPluginStart;

jest.mock('@kbn/agent-builder-tools-base/workflows', () => {
  const actual = jest.requireActual('@kbn/agent-builder-tools-base/workflows');
  return {
    ...actual,
    executeWorkflow: jest.fn(),
  };
});

const logger = loggerMock.create();
const executeWorkflowTool = (
  deps: Omit<Parameters<typeof createExecuteWorkflowTool>[0], 'logger'>
) => createExecuteWorkflowTool({ ...deps, logger });

const executeWorkflowMock = executeWorkflow as jest.MockedFunction<typeof executeWorkflow>;

// Security plugin disabled by default in these tests -> privilege checks allow.
const getSecurity = () => undefined;

const invokeHandler = async (
  tool: ReturnType<typeof executeWorkflowTool>,
  input: unknown,
  context: unknown
) => (await tool.handler(input as never, context as never)) as ToolHandlerStandardReturn;

describe('executeWorkflowTool', () => {
  const workflowsManagement = {
    management: { __mock: 'workflowsApi' },
  } as any;

  const successExecution = {
    execution_id: 'exec-1',
    status: ExecutionStatus.COMPLETED,
    workflow_id: 'wf-1',
    started_at: '2025-01-01T00:00:00.000Z',
    finished_at: '2025-01-01T00:00:01.000Z',
    workflow_name: 'Test Workflow',
  };

  const buildContext = (
    overrides: Partial<{
      get: jest.Mock;
      interactive: boolean;
      promptStatus: ConfirmationStatus;
      autoApprovedApis: Array<{ target: 'kibana'; api: string }>;
      callSource: ToolCallSource;
    }> = {}
  ) =>
    ({
      request: { __mock: 'request' },
      spaceId: 'default',
      attachments: {
        get: overrides.get ?? jest.fn(),
      },
      executionMode: AgentExecutionMode.conversation,
      // Off by default so the legacy cases keep the pre-confirmation behaviour.
      interactivity: {
        enabled: overrides.interactive ?? false,
        auto_approved_apis: overrides.autoApprovedApis,
      },
      callContext: { toolCallId: 'tc-1', callSource: overrides.callSource ?? 'user' },
      prompts: {
        checkConfirmationStatus: jest
          .fn()
          .mockReturnValue({ status: overrides.promptStatus ?? ConfirmationStatus.unprompted }),
        askForConfirmation: jest.fn((definition) => ({
          prompt: { type: 'confirmation', ...definition },
        })),
      },
    }) as any;

  beforeEach(() => {
    executeWorkflowMock.mockReset();
  });

  it('executes a saved workflow when only `workflowId` is provided', async () => {
    executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

    const result = await invokeHandler(
      tool,
      { workflowId: 'wf-1', inputs: { a: 1 } },
      buildContext()
    );

    expect(executeWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'wf-1',
        workflowParams: { a: 1 },
        workflowApi: workflowsManagement.management,
        spaceId: 'default',
        waitForCompletion: true,
      })
    );
    expect(result.results[0]).toEqual({
      type: 'other',
      data: { execution: successExecution },
    });
  });

  describe('availability', () => {
    const securityWith = (atSpace: jest.Mock) => () =>
      ({
        authz: {
          actions: { api: { get: (a: string) => `api:${a}` } },
          checkPrivilegesWithRequest: () => ({ atSpace }),
        },
      }) as any;
    const getAvailabilityWith = (
      isWorkflowsAvailable: boolean,
      securityGetter: Parameters<typeof executeWorkflowTool>[0]['getSecurity']
    ) =>
      executeWorkflowTool({
        workflowsManagement: { management: { isWorkflowsAvailable } } as any,
        getSecurity: securityGetter,
        getActions,
      }).availability!.handler({ request: {} as any, uiSettings: {} as any, spaceId: 'default' });
    const getAvailability = (isWorkflowsAvailable: boolean, atSpace: jest.Mock) =>
      getAvailabilityWith(isWorkflowsAvailable, securityWith(atSpace));

    it('caches the result per space and principal', () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

      expect(tool.availability?.cacheMode).toBe('space-user');
    });

    it('is available when Workflows is available and the caller can execute workflows', async () => {
      const atSpace = jest.fn().mockResolvedValue({ hasAllRequested: true });

      await expect(getAvailability(true, atSpace)).resolves.toEqual({ status: 'available' });
    });

    it('is available when the Security plugin is disabled', async () => {
      await expect(getAvailabilityWith(true, () => undefined)).resolves.toEqual({
        status: 'available',
      });
    });

    it('logs a warning when the privilege check fails', async () => {
      const atSpace = jest.fn().mockRejectedValue(new Error('es down'));

      await getAvailability(true, atSpace);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('es down'));
    });

    it.each([
      ['Workflows is not available', false, jest.fn().mockResolvedValue({ hasAllRequested: true })],
      [
        'the caller lacks the privilege',
        true,
        jest.fn().mockResolvedValue({ hasAllRequested: false }),
      ],
      ['the privilege check fails', true, jest.fn().mockRejectedValue(new Error('es down'))],
    ])('is unavailable when %s', async (_case, isWorkflowsAvailable, atSpace) => {
      await expect(getAvailability(isWorkflowsAvailable, atSpace)).resolves.toMatchObject({
        status: 'unavailable',
      });
    });
  });

  it.each([{ workflowId: 'wf-1' }, { yaml: 'name: Inline workflow' }, { attachmentId: 'att-1' }])(
    'does not execute %j when the caller lacks execute privilege',
    async (input) => {
      const atSpace = jest.fn().mockResolvedValue({ hasAllRequested: false });
      const denyingSecurity = () =>
        ({
          authz: {
            actions: { api: { get: (a: string) => `api:${a}` } },
            checkPrivilegesWithRequest: () => ({ atSpace }),
          },
        }) as any;
      const tool = executeWorkflowTool({
        workflowsManagement,
        getSecurity: denyingSecurity,
        getActions,
      });

      const result = await invokeHandler(
        tool,
        input,
        buildContext({
          get: jest.fn().mockReturnValue({
            type: WORKFLOW_YAML_ATTACHMENT_TYPE,
            data: { data: { yaml: 'name: Attached workflow' } },
          }),
        })
      );

      expect(atSpace).toHaveBeenCalledWith('default', {
        kibana: ['api:workflowsManagement:execute'],
      });
      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.results[0]).toEqual(expect.objectContaining({ type: 'error' }));
    }
  );

  it('executes an inline yaml workflow when only `yaml` is provided', async () => {
    executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

    await invokeHandler(
      tool,
      { yaml: 'version: "1"\nname: inline\ntriggers:\n  - type: manual\nsteps: []\n' },
      buildContext()
    );

    expect(executeWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        yaml: 'version: "1"\nname: inline\ntriggers:\n  - type: manual\nsteps: []\n',
        workflowId: undefined,
        name: undefined,
        workflowParams: {},
      })
    );
  });

  it('resolves and executes a workflow yaml attachment when only `attachmentId` is provided', async () => {
    executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });

    const get = jest.fn().mockReturnValue({
      id: 'att-1',
      version: 1,
      type: WORKFLOW_YAML_ATTACHMENT_TYPE,
      data: {
        data: {
          yaml: 'version: "1"\nname: from-attachment\ntriggers:\n  - type: manual\nsteps: []\n',
          workflowId: 'saved-or-pending',
          name: 'from-attachment',
        },
      },
    });
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

    await invokeHandler(tool, { attachmentId: 'att-1', inputs: { b: 2 } }, buildContext({ get }));

    expect(get).toHaveBeenCalledWith('att-1');
    expect(executeWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        yaml: 'version: "1"\nname: from-attachment\ntriggers:\n  - type: manual\nsteps: []\n',
        workflowId: 'saved-or-pending',
        name: 'from-attachment',
        workflowParams: { b: 2 },
      })
    );
  });

  it('forwards `waitForCompletion: false`', async () => {
    executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

    await invokeHandler(tool, { workflowId: 'wf-1', waitForCompletion: false }, buildContext());

    expect(executeWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({ waitForCompletion: false })
    );
  });

  it('returns an error result when zero modes are provided', async () => {
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
    const result = await invokeHandler(tool, {}, buildContext());
    expect(executeWorkflowMock).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe('error');
    expect(JSON.stringify(result.results[0])).toContain('Exactly one');
  });

  it('returns an error result when two modes are provided', async () => {
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
    const result = await invokeHandler(
      tool,
      {
        workflowId: 'wf-1',
        yaml: 'version: "1"\nname: x\ntriggers:\n  - type: manual\nsteps: []\n',
      },
      buildContext()
    );
    expect(executeWorkflowMock).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe('error');
  });

  it('returns an error result when all three modes are provided', async () => {
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
    const result = await invokeHandler(
      tool,
      {
        workflowId: 'wf-1',
        yaml: 'version: "1"\nname: x\ntriggers:\n  - type: manual\nsteps: []\n',
        attachmentId: 'att-1',
      },
      buildContext()
    );
    expect(executeWorkflowMock).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe('error');
  });

  it('returns an error result when the attachment is missing', async () => {
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
    const result = await invokeHandler(
      tool,
      { attachmentId: 'missing' },
      buildContext({ get: jest.fn().mockReturnValue(undefined) })
    );
    expect(executeWorkflowMock).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe('error');
    expect(JSON.stringify(result.results[0])).toContain('not found');
  });

  it('returns an error result when the attachment is not a workflow yaml attachment', async () => {
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
    const result = await invokeHandler(
      tool,
      { attachmentId: 'att-wrong' },
      buildContext({
        get: jest.fn().mockReturnValue({
          id: 'att-wrong',
          version: 1,
          type: 'something_else',
          data: { data: {} },
        }),
      })
    );
    expect(executeWorkflowMock).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe('error');
    expect(JSON.stringify(result.results[0])).toContain('not a workflow attachment');
  });

  it('returns an error result when the helper reports failure', async () => {
    executeWorkflowMock.mockResolvedValueOnce({ success: false, error: 'boom' });
    const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
    const result = await invokeHandler(tool, { workflowId: 'wf-1' }, buildContext());
    expect(result.results[0].type).toBe('error');
    expect(JSON.stringify(result.results[0])).toContain('boom');
  });

  describe('confirmation', () => {
    const UNSAFE_YAML = `name: Notify
triggers:
  - type: manual
steps:
  - name: read
    type: elasticsearch.search
    with:
      index: logs
  - name: drop
    type: elasticsearch.indices.delete
    with:
      index: logs
`;
    const SAFE_YAML = `name: Read only
triggers:
  - type: manual
steps:
  - name: read
    type: elasticsearch.search
    with:
      index: logs
  - name: log
    type: console
    with:
      message: done
`;
    const NON_DESTRUCTIVE_WRITE_YAML = `name: Create index
triggers:
  - type: manual
steps:
  - name: create
    type: elasticsearch.indices.create
    with:
      index: test-kir-100
`;

    it('asks before running inline YAML with an unsafe step', async () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({ interactive: true });

      const result = (await tool.handler({ yaml: UNSAFE_YAML } as never, context)) as any;

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.prompt.color).toBe('danger');
      expect(result.prompt.message).toContain('`drop` (`elasticsearch.indices.delete`)');
      expect(result.prompt.message).not.toContain('`read`');
    });

    it('asks with warning color before running inline YAML with a non-destructive write step', async () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({ interactive: true });

      const result = (await tool.handler(
        { yaml: NON_DESTRUCTIVE_WRITE_YAML } as never,
        context
      )) as any;

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.prompt.color).toBe('warning');
      expect(result.prompt.message).toContain('`create` (`elasticsearch.indices.create`)');
    });

    it('runs without asking when every step is safe', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({ interactive: true });

      await tool.handler({ yaml: SAFE_YAML } as never, context);

      expect(context.prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeWorkflowMock).toHaveBeenCalled();
    });

    it('reads a persisted workflow to decide', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({ name: 'Notify', yaml: UNSAFE_YAML });
      const tool = executeWorkflowTool({
        workflowsManagement: { management: { getWorkflow } } as any,
        getSecurity,
        getActions,
      });
      const context = buildContext({ interactive: true });

      const result = (await tool.handler({ workflowId: 'wf-1' } as never, context)) as any;

      expect(getWorkflow).toHaveBeenCalledWith('wf-1', 'default', context.request);
      expect(result.prompt.title).toContain('Notify');
    });

    it('hides step details from a caller without the workflow read privilege', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({ name: 'Notify', yaml: UNSAFE_YAML });
      const atSpace = jest
        .fn()
        .mockImplementation(async (_space: string, { kibana }: { kibana: string[] }) => ({
          hasAllRequested: kibana.includes('api:workflowsManagement:execute'),
        }));
      const executeOnlySecurity = () =>
        ({
          authz: {
            actions: { api: { get: (a: string) => `api:${a}` } },
            checkPrivilegesWithRequest: () => ({ atSpace }),
          },
        }) as any;
      const tool = executeWorkflowTool({
        workflowsManagement: { management: { getWorkflow } } as any,
        getSecurity: executeOnlySecurity,
        getActions,
      });
      const context = buildContext({ interactive: true });

      const result = (await tool.handler({ workflowId: 'wf-1' } as never, context)) as any;

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.prompt.title).toContain('wf-1');
      expect(result.prompt.title).not.toContain('Notify');
      expect(result.prompt.message).not.toContain('drop');
    });

    it.each([
      ['without', false],
      ['with', true],
    ])(
      'shows the steps of a managed workflow only to a caller with the managed read privilege (%s)',
      async (_label, hasReadManaged) => {
        const getWorkflow = jest
          .fn()
          .mockResolvedValue({ name: 'Notify', yaml: UNSAFE_YAML, managed: true });
        const atSpace = jest
          .fn()
          .mockImplementation(async (_space: string, { kibana }: { kibana: string[] }) => ({
            hasAllRequested: kibana.every(
              (action) => hasReadManaged || action !== 'api:workflowsManagement:managed:read'
            ),
          }));
        const readSecurity = () =>
          ({
            authz: {
              actions: { api: { get: (a: string) => `api:${a}` } },
              checkPrivilegesWithRequest: () => ({ atSpace }),
            },
          }) as any;
        const tool = executeWorkflowTool({
          workflowsManagement: { management: { getWorkflow } } as any,
          getSecurity: readSecurity,
          getActions,
        });

        const result = (await tool.handler(
          { workflowId: 'wf-1' } as never,
          buildContext({ interactive: true })
        )) as any;

        expect(executeWorkflowMock).not.toHaveBeenCalled();
        if (hasReadManaged) {
          expect(result.prompt.title).toContain('Notify');
          expect(result.prompt.message).toContain('drop');
        } else {
          expect(result.prompt.title).toContain('wf-1');
          expect(result.prompt.title).not.toContain('Notify');
          expect(result.prompt.message).not.toContain('drop');
        }
      }
    );

    it('runs after the user accepts', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({
        interactive: true,
        promptStatus: ConfirmationStatus.accepted,
      });

      await tool.handler({ yaml: UNSAFE_YAML } as never, context);

      expect(executeWorkflowMock).toHaveBeenCalled();
    });

    it('does not run after the user declines', async () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({
        interactive: true,
        promptStatus: ConfirmationStatus.rejected,
      });

      const result = (await tool.handler({ yaml: UNSAFE_YAML } as never, context)) as any;

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.results[0].type).toBe('error');
      expect(result.results[0].data.metadata?.declined_reason).toBeUndefined();
    });

    it('refuses an agent run with unsafe steps when no user is present, tagged as an auto-declined prompt', async () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({ interactive: false, callSource: 'agent' });

      const result = await invokeHandler(tool, { yaml: UNSAFE_YAML }, context);

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.results[0]).toEqual(
        expect.objectContaining({
          type: 'error',
          data: {
            message: expect.stringContaining('workflows.post-workflows-test'),
            metadata: { declined_reason: NON_INTERACTIVE_DECLINED_REASON },
          },
        })
      );
    });

    it('runs an agent run with only safe steps when no user is present', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

      await tool.handler(
        { yaml: SAFE_YAML } as never,
        buildContext({ interactive: false, callSource: 'agent' })
      );

      expect(executeWorkflowMock).toHaveBeenCalled();
    });

    it('runs an agent run with unsafe steps that pre-approved workflows.*', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

      await tool.handler(
        { yaml: UNSAFE_YAML } as never,
        buildContext({
          interactive: false,
          callSource: 'agent',
          autoApprovedApis: [{ target: 'kibana', api: 'workflows.*' }],
        })
      );

      expect(executeWorkflowMock).toHaveBeenCalled();
    });

    it('keeps running a call from an MCP client without a prompt', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({ interactive: false, callSource: 'mcp' });

      await tool.handler({ yaml: UNSAFE_YAML } as never, context);

      expect(context.prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeWorkflowMock).toHaveBeenCalled();
    });

    it('shows the step parameters and the run inputs', async () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({ interactive: true });

      const result = (await tool.handler(
        { yaml: UNSAFE_YAML, inputs: { reason: 'cleanup' } } as never,
        context
      )) as any;

      const { message } = result.prompt;
      expect(message).toContain('`drop` (`elasticsearch.indices.delete`)');
      expect(message).toContain('  index: logs');
      expect(message).toContain('**The agent will send:**');
      expect(message).toContain('"reason": "cleanup"');
    });

    it('shows the run inputs but not the step parameters to a caller without read', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({ name: 'Notify', yaml: UNSAFE_YAML });
      const atSpace = jest
        .fn()
        .mockImplementation(async (_space: string, { kibana }: { kibana: string[] }) => ({
          hasAllRequested: kibana.includes('api:workflowsManagement:execute'),
        }));
      const tool = executeWorkflowTool({
        workflowsManagement: { management: { getWorkflow } } as any,
        getActions,
        getSecurity: () =>
          ({
            authz: {
              actions: { api: { get: (a: string) => `api:${a}` } },
              checkPrivilegesWithRequest: () => ({ atSpace }),
            },
          }) as any,
      });

      const result = (await tool.handler(
        { workflowId: 'wf-1', inputs: { reason: 'cleanup' } } as never,
        buildContext({ interactive: true })
      )) as any;

      expect(result.prompt.message).not.toContain('index: logs');
      expect(result.prompt.message).toContain('"reason": "cleanup"');
    });

    it('asks again when the persisted definition changed after the prompt', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({ name: 'Notify', yaml: UNSAFE_YAML });
      const tool = executeWorkflowTool({
        workflowsManagement: { management: { getWorkflow } } as any,
        getSecurity,
        getActions,
      });
      const first = buildContext({ interactive: true });
      await tool.handler({ workflowId: 'wf-1' } as never, first);
      const shownId = first.prompts.askForConfirmation.mock.calls[0][0].id;

      getWorkflow.mockResolvedValue({
        name: 'Notify',
        yaml: UNSAFE_YAML.replace('index: logs\n', 'index: everything\n'),
      });
      const afterAccept = buildContext({ interactive: true });
      afterAccept.prompts.checkConfirmationStatus.mockImplementation((id: string) => ({
        status: id === shownId ? ConfirmationStatus.accepted : ConfirmationStatus.unprompted,
      }));
      await tool.handler({ workflowId: 'wf-1' } as never, afterAccept);

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(afterAccept.prompts.askForConfirmation.mock.calls[0][0].id).not.toBe(shownId);
    });

    it('runs after acceptance when the persisted definition did not change', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const getWorkflow = jest.fn().mockResolvedValue({ name: 'Notify', yaml: UNSAFE_YAML });
      const tool = executeWorkflowTool({
        workflowsManagement: { management: { getWorkflow } } as any,
        getSecurity,
        getActions,
      });
      const first = buildContext({ interactive: true });
      await tool.handler({ workflowId: 'wf-1' } as never, first);
      const shownId = first.prompts.askForConfirmation.mock.calls[0][0].id;

      const afterAccept = buildContext({ interactive: true });
      afterAccept.prompts.checkConfirmationStatus.mockImplementation((id: string) => ({
        status: id === shownId ? ConfirmationStatus.accepted : ConfirmationStatus.unprompted,
      }));
      await tool.handler({ workflowId: 'wf-1' } as never, afterAccept);

      expect(executeWorkflowMock).toHaveBeenCalled();
    });

    it('asks when the steps cannot be read because of a recursive alias', async () => {
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });

      const result = (await tool.handler(
        { yaml: 'name: &a\n  b: *a\nsteps:\n  - name: log\n    type: console\n' } as never,
        buildContext({ interactive: true })
      )) as any;

      expect(executeWorkflowMock).not.toHaveBeenCalled();
      expect(result.prompt.message).toContain('Workflow YAML has a recursive alias.');
    });

    it('skips the prompt when the run pre-approved the execute_api selector', async () => {
      executeWorkflowMock.mockResolvedValueOnce({ success: true, execution: successExecution });
      const tool = executeWorkflowTool({ workflowsManagement, getSecurity, getActions });
      const context = buildContext({
        interactive: true,
        autoApprovedApis: [{ target: 'kibana', api: 'workflows.post-workflows-test' }],
      });

      await tool.handler({ yaml: UNSAFE_YAML } as never, context);

      expect(context.prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeWorkflowMock).toHaveBeenCalled();
    });
  });
});
