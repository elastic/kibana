/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ActionExecutionSourceType } from '@kbn/actions-plugin/server';
import { platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import { AgentPromptType, AuthorizationStatus } from '@kbn/agent-builder-common/agents';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { ErrorResult, OtherResult } from '@kbn/agent-builder-common/tools/tool_result';
import type {
  ToolHandlerContext,
  ToolHandlerPromptReturn,
  ToolHandlerStandardReturn,
} from '@kbn/agent-builder-server/tools/handler';
import {
  isSelectedActionEnabled,
  OAUTH_AUTHORIZATION_CODE_AUTH_ID,
  EARS_AUTH_ID,
} from '@kbn/connector-specs';
import {
  createExecuteConnectorSubActionTool,
  executeConnectorSubActionArgsSchema,
} from './execute_connector_sub_action';
import type { ConnectorToolsOptions } from './types';

jest.mock('@kbn/connector-specs', () => ({
  ...jest.requireActual('@kbn/connector-specs'),
  isSelectedActionEnabled: jest.fn(),
}));

const isSelectedActionEnabledMock = isSelectedActionEnabled as jest.MockedFunction<
  typeof isSelectedActionEnabled
>;

const mockExecute = jest.fn();
const mockGet = jest.fn();
const mockGetActionsClientWithRequest = jest.fn(() =>
  Promise.resolve({ execute: mockExecute, get: mockGet })
);
const mockListTypes = jest.fn();
const getActions: ConnectorToolsOptions['getActions'] = jest.fn(() =>
  Promise.resolve({
    getActionsClientWithRequest: mockGetActionsClientWithRequest,
    listTypes: mockListTypes,
  })
) as unknown as ConnectorToolsOptions['getActions'];

interface TestAction {
  name: string;
  isTool: boolean;
  scope?: 'read' | 'write' | 'destroy';
}

/** Makes the actions registry serve a spec summary for the given connector type. */
const setSpecSummary = (id: string, actions: TestAction[], hasDynamicActions = false) => {
  mockListTypes.mockReturnValue([
    {
      id,
      specSummary: {
        id,
        displayName: id,
        description: `${id} connector`,
        isTechnicalPreview: false,
        authTypeIds: [],
        isEarsExperimental: false,
        actions: actions.map(({ name, isTool, scope = 'read' }) => ({ name, isTool, scope })),
        ...(hasDynamicActions ? { hasDynamicActions } : {}),
      },
    },
  ]);
};

const getInference: ConnectorToolsOptions['getInference'] = jest.fn(() =>
  Promise.resolve({} as unknown as ReturnType<ConnectorToolsOptions['getInference']>)
);

const mockCheckAuthorizationStatus = jest.fn();
const mockAskForAuthorization = jest.fn();

const mockContext = {
  spaceId: 'default',
  esClient: { asCurrentUser: {} },
  request: { id: 'test-request' },
  savedObjectsClient: {},
  attachments: {},
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  callContext: {
    toolId: platformCoreTools.executeConnectorSubAction,
    toolCallId: 'call-1',
    callSource: 'agent',
  },
  runContext: { runId: 'run-1', stack: [] },
  prompts: {
    checkConfirmationStatus: jest.fn(),
    checkAuthorizationStatus: mockCheckAuthorizationStatus,
    askForConfirmation: jest.fn(),
    askForAuthorization: mockAskForAuthorization,
  },
} as unknown as ToolHandlerContext;

describe('createExecuteConnectorSubActionTool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Default: connector resolves to .slack2, spec found, action is a tool
    mockGet.mockResolvedValue({ id: 'conn-123', actionTypeId: '.slack2' });
    setSpecSummary('.slack2', [
      { name: 'searchMessages', isTool: true },
      { name: 'listChannels', isTool: true },
      { name: 'sendMessage', isTool: true },
    ]);
    isSelectedActionEnabledMock.mockReturnValue(true);
    mockCheckAuthorizationStatus.mockReturnValue({ status: AuthorizationStatus.unprompted });
    mockAskForAuthorization.mockImplementation((definition) => ({
      prompt: { type: AgentPromptType.authorization, ...definition },
    }));
  });

  it('has correct id, type, and tags', () => {
    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    expect(tool.id).toBe(platformCoreTools.executeConnectorSubAction);
    expect(tool.type).toBe(ToolType.builtin);
    expect(tool.tags).toEqual(['connector', 'sub-action']);
  });

  it('is not gated behind an availability check (graduated from experimental)', () => {
    // Regression guard: this tool used to be unavailable unless
    // agentBuilder:experimentalFeatures was enabled. It must stay ungated.
    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    expect(tool.availability).toBeUndefined();
  });

  describe('schema (strict, no structural normalization)', () => {
    it('rejects flattened sub-action fields at the root (unknown keys)', () => {
      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = tool.schema.safeParse({
        connectorId: 'conn-123',
        subAction: 'searchMessages',
        messageId: 'm1',
      });
      expect(result.success).toBe(false);
    });

    it('rejects snake_case aliases (strict canonical keys only)', () => {
      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = tool.schema.safeParse({
        connector_id: 'conn-123',
        sub_action: 'searchMessages',
        params: { query: 'hi' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects payloads missing connectorId and subAction', () => {
      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = tool.schema.safeParse({ messageId: '123' });
      expect(result.success).toBe(false);
    });

    it('includes actionable validation messages for empty connectorId or subAction', () => {
      const emptyConnectorId = executeConnectorSubActionArgsSchema.safeParse({
        connectorId: '',
        subAction: 'searchMessages',
        params: {},
      });
      expect(emptyConnectorId.success).toBe(false);
      if (!emptyConnectorId.success) {
        expect(
          emptyConnectorId.error.issues.some((i) => i.message.includes('connector attachment'))
        ).toBe(true);
      }

      const emptySubAction = executeConnectorSubActionArgsSchema.safeParse({
        connectorId: 'conn-123',
        subAction: '',
        params: {},
      });
      expect(emptySubAction.success).toBe(false);
      if (!emptySubAction.success) {
        expect(emptySubAction.error.issues.some((i) => i.message.includes('infer'))).toBe(true);
      }
    });
  });

  describe('connector_ids scoping', () => {
    it('returns an error when connector_id is not in agentConfiguration.connector_ids', async () => {
      const context = {
        ...mockContext,
        agentConfiguration: { connector_ids: ['other-id'] },
      } as unknown as ToolHandlerContext;

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        context
      );

      expect(mockGet).not.toHaveBeenCalled();
      expect(mockExecute).not.toHaveBeenCalled();
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
      expect(
        ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
      ).toContain("Connector 'conn-123' is not available to this agent");
    });

    it('proceeds normally when connector_id is in agentConfiguration.connector_ids', async () => {
      mockExecute.mockResolvedValue({ status: 'ok', data: { ok: true } });
      const context = {
        ...mockContext,
        agentConfiguration: { connector_ids: ['conn-123'] },
      } as unknown as ToolHandlerContext;

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        context
      );

      expect(mockGet).toHaveBeenCalledWith({ id: 'conn-123' });
      expect(mockExecute).toHaveBeenCalled();
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.other);
    });

    it('blocks all connectors when agentConfiguration.connector_ids is an empty array', async () => {
      const context = {
        ...mockContext,
        agentConfiguration: { connector_ids: [] },
      } as unknown as ToolHandlerContext;

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        context
      );

      expect(mockGet).not.toHaveBeenCalled();
      expect(mockExecute).not.toHaveBeenCalled();
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    });

    it('allows all connectors when there is no agent context at all (agentConfiguration is undefined)', async () => {
      mockExecute.mockResolvedValue({ status: 'ok', data: { ok: true } });

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect(mockGet).toHaveBeenCalledWith({ id: 'conn-123' });
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.other);
    });

    it('blocks all connectors when agentConfiguration is present but connector_ids is not set', async () => {
      const context = {
        ...mockContext,
        agentConfiguration: {},
      } as unknown as ToolHandlerContext;

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        context
      );

      expect(mockGet).not.toHaveBeenCalled();
      expect(mockExecute).not.toHaveBeenCalled();
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
      expect(
        ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
      ).toContain("Connector 'conn-123' is not available to this agent");
    });
  });

  it('executes a sub-action successfully', async () => {
    mockExecute.mockResolvedValue({
      status: 'ok',
      data: { messages: [{ text: 'hello' }] },
    });

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'searchMessages',
        params: { query: 'hello' },
      },
      mockContext
    );

    expect(getActions).toHaveBeenCalled();
    expect(mockGetActionsClientWithRequest).toHaveBeenCalledWith(mockContext.request);
    expect(mockGet).toHaveBeenCalledWith({ id: 'conn-123' });
    expect(mockExecute).toHaveBeenCalledWith({
      actionId: 'conn-123',
      params: {
        subAction: 'searchMessages',
        subActionParams: { query: 'hello' },
      },
      source: {
        type: ActionExecutionSourceType.AGENT_BUILDER,
        source: { toolId: platformCoreTools.executeConnectorSubAction },
      },
    });
    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.other);
    expect(((result as ToolHandlerStandardReturn).results[0] as OtherResult).data).toEqual({
      messages: [{ text: 'hello' }],
    });
  });

  it('passes the run ids from the server context on the action source', async () => {
    mockExecute.mockResolvedValue({ status: 'ok', data: { ok: true } });

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'listChannels',
        params: { execution_id: 'forged' },
      },
      {
        ...mockContext,
        runContext: {
          runId: 'run-1',
          stack: [
            {
              type: 'agent',
              agentId: 'agent-1',
              executionId: 'exec-1',
              rootExecutionId: 'exec-1',
              conversationId: 'conv-1',
            },
          ],
        },
      } as unknown as ToolHandlerContext
    );

    expect(mockExecute.mock.calls[0][0].source.source.runContext).toEqual({
      conversationId: 'conv-1',
      executionId: 'exec-1',
    });
  });

  it('defaults params to empty object', async () => {
    mockExecute.mockResolvedValue({ status: 'ok', data: { ok: true } });

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'listChannels',
        params: {},
      },
      mockContext
    );

    expect(mockExecute).toHaveBeenCalledWith({
      actionId: 'conn-123',
      params: {
        subAction: 'listChannels',
        subActionParams: {},
      },
      source: {
        type: ActionExecutionSourceType.AGENT_BUILDER,
        source: { toolId: platformCoreTools.executeConnectorSubAction },
      },
    });
  });

  it('returns error when no connector spec is found for the type', async () => {
    mockGet.mockResolvedValue({ id: 'conn-123', actionTypeId: '.unknown' });
    mockListTypes.mockReturnValue([{ id: '.stack' }]);

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'doSomething',
        params: {},
      },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain("No connector spec found for type '.unknown'");
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it('returns error when sub-action has isTool: false (workflow-only action)', async () => {
    setSpecSummary('.slack2', [
      { name: 'searchMessages', isTool: true },
      { name: 'archiveChannel', isTool: false, scope: 'destroy' },
    ]);

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      { connectorId: 'conn-123', subAction: 'archiveChannel', params: {} },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain('is not available as an agent tool');
    expect(mockExecute).not.toHaveBeenCalled();
  });

  describe('dynamic actions', () => {
    const callDynamic = async (selectedActions: string[] | null | undefined) => {
      setSpecSummary('.slack2', [{ name: 'listTools', isTool: true }], true);
      mockGet.mockResolvedValue({
        id: 'conn-123',
        actionTypeId: '.slack2',
        config: { selectedActions },
      });
      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      return tool.handler(
        { connectorId: 'conn-123', subAction: 'remote_tool', params: {} },
        mockContext
      );
    };

    it('runs a selected action that is not in the spec', async () => {
      mockExecute.mockResolvedValue({ status: 'ok', data: {} });

      await callDynamic(['remote_tool']);

      expect(mockExecute).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({ subAction: 'remote_tool' }),
        })
      );
    });

    it.each([[undefined], [null], [['other_tool']]])(
      'rejects an action that is not in the spec when selectedActions is %p',
      async (selectedActions) => {
        const result = await callDynamic(selectedActions);

        expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
        expect(mockExecute).not.toHaveBeenCalled();
      }
    );
  });

  it('returns error when sub-action is not in selectedActions allowlist', async () => {
    isSelectedActionEnabledMock.mockReturnValueOnce(false);

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      { connectorId: 'conn-123', subAction: 'sendMessage', params: {} },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain('is not enabled');
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it('returns error when connector resolution fails', async () => {
    mockGet.mockRejectedValue(new Error('Saved object not found'));

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      {
        connectorId: 'bad-id',
        subAction: 'search',
        params: {},
      },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain("Failed to resolve connector 'bad-id'");
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it('returns error result when execute throws', async () => {
    mockExecute.mockRejectedValue(new Error('Connector execution failed'));

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'searchMessages',
        params: {},
      },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain('Connector execution failed');
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain("sub-action 'searchMessages'");
  });

  it('returns error result when connector returns error status', async () => {
    mockExecute.mockResolvedValue({
      status: 'error',
      message: 'Rate limited',
      serviceMessage: 'Too many requests',
    });

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'sendMessage',
        params: { text: 'hi' },
      },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect(
      ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data.message
    ).toContain('Rate limited');
  });

  describe('error hints by HTTP status', () => {
    const subActionHint = 'Check the connector attachment for the correct sub-action names';

    const now = Date.parse('2026-10-26T12:00:00Z');
    const inSeconds = (seconds: number) => new Date(now + seconds * 1000);

    let dateNowSpy: jest.SpyInstance<number, []>;

    beforeEach(() => {
      dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(now);
    });

    afterEach(() => {
      dateNowSpy.mockRestore();
    });

    const executeWithErrorMeta = async (errorMeta?: Record<string, unknown>, retry?: unknown) => {
      mockExecute.mockResolvedValue({
        status: 'error',
        message: 'Request failed',
        serviceMessage: 'service said no',
        ...(errorMeta ? { errorMeta } : {}),
        ...(retry !== undefined ? { retry } : {}),
      });
      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );
      return ((result as ToolHandlerStandardReturn).results[0] as ErrorResult).data;
    };

    it('tells the agent to wait the Retry-After delay on a 429, without the sub-action hint', async () => {
      const data = await executeWithErrorMeta({ statusCode: 429 }, inSeconds(30));

      expect(data.message).toContain('rate limiting');
      expect(data.message).toContain('Wait 30 seconds before retrying');
      expect(data.message).not.toContain(subActionHint);
      expect(data.metadata).toEqual({
        connectorId: 'conn-123',
        subAction: 'searchMessages',
        serviceMessage: 'service said no',
        statusCode: 429,
        retryAfterSeconds: 30,
      });
    });

    it('allows a single retry on a 429 without a retry delay', async () => {
      const data = await executeWithErrorMeta({ statusCode: 429 });

      expect(data.message).toContain('rate limiting');
      expect(data.message).toContain('Retry at most once after a short wait');
      expect(data.message).not.toContain(subActionHint);
      expect(data.metadata).not.toHaveProperty('retryAfterSeconds');
    });

    it('counts the wait from now, and never below zero', async () => {
      const later = await executeWithErrorMeta({ statusCode: 429 }, inSeconds(29.2));
      const past = await executeWithErrorMeta({ statusCode: 429 }, inSeconds(-10));

      expect(later.metadata).toMatchObject({ retryAfterSeconds: 30 });
      expect(past.message).toContain('Wait 0 seconds before retrying');
    });

    it('ignores a retry that is not a date', async () => {
      const data = await executeWithErrorMeta({ statusCode: 429 }, false);

      expect(data.message).toContain('Retry at most once after a short wait');
      expect(data.metadata).not.toHaveProperty('retryAfterSeconds');
    });

    it.each([401, 403])('points at the connector credentials on a %i', async (statusCode) => {
      const data = await executeWithErrorMeta({ statusCode });

      expect(data.message).toContain("check the connector's credentials");
      expect(data.message).not.toContain(subActionHint);
      expect(data.metadata).toMatchObject({ statusCode });
    });

    it('treats a 403 with a retry delay as a rate limit, not a credentials error', async () => {
      const data = await executeWithErrorMeta({ statusCode: 403 }, inSeconds(45));

      expect(data.message).toContain('rate limiting');
      expect(data.message).toContain('Wait 45 seconds before retrying');
      expect(data.message).not.toContain('credentials');
      expect(data.metadata).toMatchObject({ statusCode: 403, retryAfterSeconds: 45 });
    });

    it.each([500, 502, 503])('reports a failing service on a %i', async (statusCode) => {
      const data = await executeWithErrorMeta({ statusCode });

      expect(data.message).toContain('The service failed to handle the request');
      expect(data.message).toContain('Retry at most once');
      expect(data.message).not.toContain('Wait');
      expect(data.message).not.toContain(subActionHint);
    });

    it('tells the agent to wait the retry delay on a 503', async () => {
      const data = await executeWithErrorMeta({ statusCode: 503 }, inSeconds(120));

      expect(data.message).toContain('The service failed to handle the request');
      expect(data.message).toContain(
        'Wait 120 seconds before retrying this sub-action. Retry at most once;'
      );
      expect(data.metadata).toMatchObject({ statusCode: 503, retryAfterSeconds: 120 });
    });

    it.each([400, 404, 422])('keeps the sub-action hint on a %i', async (statusCode) => {
      const data = await executeWithErrorMeta({ statusCode });

      expect(data.message).toContain(subActionHint);
      expect(data.metadata).toMatchObject({ statusCode });
    });

    it('keeps the sub-action hint and adds no HTTP metadata when there is no status', async () => {
      const data = await executeWithErrorMeta();

      expect(data.message).toContain(subActionHint);
      expect(data.metadata).toEqual({
        connectorId: 'conn-123',
        subAction: 'searchMessages',
        serviceMessage: 'service said no',
      });
    });

    it('ignores a non-numeric status code', async () => {
      const data = await executeWithErrorMeta({ statusCode: '429' });

      expect(data.message).toContain(subActionHint);
      expect(data.metadata).not.toHaveProperty('statusCode');
    });
  });

  it('returns success message when data is null', async () => {
    mockExecute.mockResolvedValue({ status: 'ok', data: null });

    const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
    const result = await tool.handler(
      {
        connectorId: 'conn-123',
        subAction: 'sendMessage',
        params: { text: 'hi' },
      },
      mockContext
    );

    expect((result as ToolHandlerStandardReturn).results).toHaveLength(1);
    expect(((result as ToolHandlerStandardReturn).results[0] as OtherResult).data).toEqual({
      message: 'Sub-action executed successfully',
    });
  });

  describe('connector authorization (HITL prompt)', () => {
    const expectedPromptId = `tools.${platformCoreTools.executeConnectorSubAction}.authorization.conn-123`;

    const authErrorResult = (overrides: Record<string, unknown> = {}) => ({
      status: 'error' as const,
      message: 'an error occurred while running the action',
      serviceMessage: 'No access token found. User must complete OAuth authorization flow.',
      errorName: 'ConnectorAuthorizationError',
      errorMeta: {
        connectorName: 'My Slack',
        authMethod: OAUTH_AUTHORIZATION_CODE_AUTH_ID,
        reason: 'no_token',
      },
      ...overrides,
    });

    it('raises an authorization prompt for an oauth_authorization_code connector', async () => {
      mockExecute.mockResolvedValue(authErrorResult());

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect(mockCheckAuthorizationStatus).toHaveBeenCalledWith(expectedPromptId);
      expect(mockAskForAuthorization).toHaveBeenCalledTimes(1);
      expect((result as ToolHandlerPromptReturn).prompt).toEqual({
        type: AgentPromptType.authorization,
        id: expectedPromptId,
        connector_id: 'conn-123',
        connector_name: 'My Slack',
        connector_type: '.slack2',
        auth_method: OAUTH_AUTHORIZATION_CODE_AUTH_ID,
      });
    });

    it('raises an authorization prompt for an EARS connector', async () => {
      mockExecute.mockResolvedValue(
        authErrorResult({
          errorMeta: {
            connectorName: 'My Google',
            authMethod: EARS_AUTH_ID,
            reason: 'token_expired',
          },
        })
      );

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect((result as ToolHandlerPromptReturn).prompt).toEqual({
        type: AgentPromptType.authorization,
        id: expectedPromptId,
        connector_id: 'conn-123',
        connector_name: 'My Google',
        connector_type: '.slack2',
        auth_method: EARS_AUTH_ID,
      });
    });

    it('falls back to connectorId when the connector name is missing from the metadata', async () => {
      mockExecute.mockResolvedValue(
        authErrorResult({
          errorMeta: { authMethod: OAUTH_AUTHORIZATION_CODE_AUTH_ID, reason: 'no_token' },
        })
      );

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect((result as ToolHandlerPromptReturn).prompt).toMatchObject({
        connector_name: 'conn-123',
      });
    });

    it('does not raise a prompt for an unsupported auth method', async () => {
      mockExecute.mockResolvedValue(
        authErrorResult({
          errorMeta: { connectorName: 'My Connector', authMethod: 'basic', reason: 'no_token' },
        })
      );

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect(mockAskForAuthorization).not.toHaveBeenCalled();
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    });

    it('returns an explicit "user declined" error when authorization was declined', async () => {
      mockCheckAuthorizationStatus.mockReturnValue({ status: AuthorizationStatus.declined });
      mockExecute.mockResolvedValue(authErrorResult());

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect(mockAskForAuthorization).not.toHaveBeenCalled();
      const errorResult = (result as ToolHandlerStandardReturn).results[0] as ErrorResult;
      expect(errorResult.type).toBe(ToolResultType.error);
      expect(errorResult.data.message).toContain('declined to authorize');
      expect(errorResult.data.message).toContain('My Slack');
      expect(errorResult.data.metadata).toMatchObject({
        authorizationStatus: AuthorizationStatus.declined,
      });
    });

    it('does not re-raise the prompt when already authorized but execution still fails', async () => {
      mockCheckAuthorizationStatus.mockReturnValue({ status: AuthorizationStatus.authorized });
      mockExecute.mockResolvedValue(authErrorResult());

      const tool = createExecuteConnectorSubActionTool({ getActions, getInference });
      const result = await tool.handler(
        { connectorId: 'conn-123', subAction: 'searchMessages', params: {} },
        mockContext
      );

      expect(mockAskForAuthorization).not.toHaveBeenCalled();
      expect((result as ToolHandlerStandardReturn).results[0].type).toBe(ToolResultType.error);
    });
  });
});
