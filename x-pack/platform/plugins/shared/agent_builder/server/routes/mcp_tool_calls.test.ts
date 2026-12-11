/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { context, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { Subject } from 'rxjs';
import type { IKibanaResponse, IRouter, KibanaRequest, RequestHandler } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import { EvalSpanProcessor } from '@kbn/tracing';
import {
  GenAISemanticConventions,
  initInferenceTracerProvider,
  shutdownInferenceTracerProvider,
  UserAttributes,
  withExecuteToolSpan,
} from '@kbn/inference-tracing';
import {
  AGENT_BUILDER_TRACING_ENABLED_SETTING_ID,
  AGENT_BUILDER_TRACING_REAL_NAMES_SETTING_ID,
  AGENT_BUILDER_TRACING_TOOL_DETAILS_SETTING_ID,
  AGENT_BUILDER_TRACING_USER_DATA_SETTING_ID,
} from '@kbn/management-settings-ids';
import { platformCoreTools, ToolResultType, ToolType } from '@kbn/agent-builder-common';
import type { ToolResult } from '@kbn/agent-builder-common';
import type { InternalToolDefinition } from '@kbn/agent-builder-server';
import { z } from '@kbn/zod/v4';
import { toHashedId } from '@kbn/agent-builder-server/telemetry';
import { AgentBuilderSpanProcessor } from '../tracing';
import { DATA_STREAM_NAMESPACE_ATTR, SPACE_ID_BAGGAGE_KEY } from '../tracing/agent_builder_context';
import {
  API_KEY_ID_ATTR,
  API_KEY_NAME_ATTR,
  MCP_METHOD_NAME_ATTR,
  TOOL_CALL_SOURCE_ATTR,
  USER_AGENT_ORIGINAL_ATTR,
} from '../tracing/attributes';
import { registerMCPRoutes } from './mcp';
import type { RouteDependencies } from './types';

const BUILTIN_TOOL_ID = platformCoreTools.search;
const BUILTIN_TOOL_MCP_NAME = 'platform_core_search';
const CUSTOM_TOOL_ID = 'team.secret_tool';
const CUSTOM_TOOL_MCP_NAME = 'team_secret_tool';
const SPACE_ID = 'my-space';
const USER_PROFILE_UID = 'u_profile_1';
const USER_AGENT = 'claude-code/2.1.0';

const createTool = (id: string): InternalToolDefinition => ({
  id,
  type: ToolType.builtin,
  description: `Tool ${id}`,
  tags: [],
  configuration: {},
  readonly: false,
  experimental: false,
  isAvailable: jest.fn().mockResolvedValue({ status: 'available' }),
  getSchema: jest.fn().mockResolvedValue(z.object({ query: z.string() })),
  getHandler: jest.fn().mockResolvedValue(jest.fn()),
});

const authenticatedUser = {
  username: 'jane',
  profile_uid: USER_PROFILE_UID,
  authentication_type: 'api_key',
  api_key: { id: 'key-id', name: 'claude-code-key' },
} as AuthenticatedUser;

const successResults: ToolResult[] = [
  { tool_result_id: 'result-1', type: ToolResultType.other, data: { hits: 3 } },
];
const errorResults: ToolResult[] = [
  { tool_result_id: 'result-1', type: ToolResultType.error, data: { message: 'index not found' } },
];

describe('MCP route — tool calls', () => {
  let contextManager: AsyncLocalStorageContextManager;
  let spanExporter: InMemorySpanExporter;
  let spanProcessor: AgentBuilderSpanProcessor;
  let execute: jest.Mock;
  let logMcpToolCall: jest.Mock;
  let listTools: jest.Mock;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let postHandler: RequestHandler;
  let settings: Record<string, boolean>;

  const createRequest = (
    body: Record<string, unknown>,
    headers: Record<string, string> = { accept: 'application/json' }
  ): KibanaRequest =>
    httpServerMock.createKibanaRequest({
      method: 'post',
      path: '/api/agent_builder/mcp',
      headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT, ...headers },
      body,
    });

  const handle = async (
    request: KibanaRequest,
    responseFactory: typeof kibanaResponseFactory = kibanaResponseFactory
  ): Promise<IKibanaResponse> => {
    const handlerContext = {
      core: Promise.resolve({
        uiSettings: { client: { get: jest.fn(async (id: string) => settings[id] ?? false) } },
      }),
      licensing: Promise.resolve({ license: { status: 'active', hasAtLeast: () => true } }),
    };
    return await postHandler(
      handlerContext as unknown as Parameters<RequestHandler>[0],
      request,
      responseFactory
    );
  };

  const callMcp = (body: Record<string, unknown>, headers?: Record<string, string>) =>
    handle(createRequest(body, headers));

  const toolCallBody = (name: string, args: Record<string, unknown> = { query: 'foo' }) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });

  const callTool = (name: string, args?: Record<string, unknown>) =>
    callMcp(toolCallBody(name, args));

  /** A tool call request whose client can close it. */
  const createClosableRequest = () => {
    const aborted$ = new Subject<void>();
    const request = createRequest(toolCallBody(BUILTIN_TOOL_MCP_NAME));
    Object.defineProperty(request, 'events', { value: { aborted$, completed$: aborted$ } });

    return { request, closeRequest: () => aborted$.next() };
  };

  /** Calls a tool that runs forever, and resolves once it runs with the means to close the request. */
  const callToolThatNeverReturns = async () => {
    const toolStarted = new Promise<void>((resolve) => {
      execute.mockImplementation(() => {
        resolve();
        return new Promise(() => {});
      });
    });
    const { request, closeRequest } = createClosableRequest();

    const pendingResponse = handle(request);
    await toolStarted;

    return { request, pendingResponse, closeRequest };
  };

  /**
   * Calls a tool and resolves once its result is known, while the route still waits for the
   * caller of the call to be resolved.
   */
  const callToolAndHoldCallerLookup = async () => {
    let finishCallerLookup = () => {};
    coreStart.userProfile.bulkGet.mockReturnValue(
      new Promise((resolve) => {
        finishCallerLookup = () => resolve([]);
      })
    );
    const { request, closeRequest } = createClosableRequest();
    let markAnswered = () => {};
    const answered = new Promise<void>((resolve) => {
      markAnswered = resolve;
    });
    const pendingResponse = handle(request, {
      ...kibanaResponseFactory,
      ok: (options) => {
        markAnswered();
        return kibanaResponseFactory.ok(options);
      },
    });
    await answered;
    await new Promise((resolve) => setImmediate(resolve));

    return { request, pendingResponse, closeRequest, finishCallerLookup };
  };

  const getSpans = async (): Promise<ReadableSpan[]> => {
    await spanProcessor.forceFlush();
    return spanExporter.getFinishedSpans();
  };

  const findSpan = (spans: ReadableSpan[], name: string): ReadableSpan => {
    const span = spans.find((candidate) => candidate.name === name);
    if (!span) {
      throw new Error(
        `No span named [${name}] in [${spans.map((candidate) => candidate.name).join(', ')}]`
      );
    }
    return span;
  };

  beforeEach(() => {
    contextManager = new AsyncLocalStorageContextManager();
    context.setGlobalContextManager(contextManager);
    contextManager.enable();

    spanExporter = new InMemorySpanExporter();
    spanProcessor = new AgentBuilderSpanProcessor({
      exporter: spanExporter,
      scheduledDelayMillis: 60_000,
    });
    initInferenceTracerProvider({
      processors: [
        spanProcessor,
        new EvalSpanProcessor([
          { baggageKey: SPACE_ID_BAGGAGE_KEY, attributeKey: DATA_STREAM_NAMESPACE_ATTR },
        ]),
      ],
      resource: resourceFromAttributes({}),
    });

    settings = {
      [AGENT_BUILDER_TRACING_ENABLED_SETTING_ID]: true,
      [AGENT_BUILDER_TRACING_REAL_NAMES_SETTING_ID]: true,
      [AGENT_BUILDER_TRACING_TOOL_DETAILS_SETTING_ID]: true,
      [AGENT_BUILDER_TRACING_USER_DATA_SETTING_ID]: true,
    };

    // Stands in for the tool runner, which opens the `execute_tool` span of every tool call.
    execute = jest.fn(async ({ toolId, toolParams, source }) =>
      withExecuteToolSpan(
        toolId,
        { attributes: { [TOOL_CALL_SOURCE_ATTR]: source }, tool: { input: toolParams } },
        async () => ({ results: successResults })
      )
    );
    logMcpToolCall = jest.fn();
    listTools = jest
      .fn()
      .mockResolvedValue([createTool(BUILTIN_TOOL_ID), createTool(CUSTOM_TOOL_ID)]);
    const registry = { list: listTools, execute };

    const coreSetup = coreMock.createSetup();
    coreStart = coreMock.createStart();
    jest.mocked(coreStart.security.authc.getCurrentUser).mockReturnValue(authenticatedUser);
    coreStart.userProfile.bulkGet.mockResolvedValue([
      {
        uid: USER_PROFILE_UID,
        enabled: true,
        data: {},
        user: { username: 'jane', email: 'jane@example.com', full_name: 'Jane Doe' },
      },
    ]);
    coreSetup.getStartServices.mockResolvedValue([coreStart, {}, {}]);

    const router = {
      get: jest.fn(),
      versioned: {
        post: jest.fn().mockReturnValue({
          addVersion: jest.fn((_config: unknown, handler: RequestHandler) => {
            postHandler = handler;
          }),
        }),
      },
    } as unknown as jest.Mocked<IRouter>;

    registerMCPRoutes({
      router,
      coreSetup,
      logger: loggingSystemMock.createLogger(),
      getInternalServices: () => ({
        auditLogService: { logMcpToolCall },
        tools: { getRegistry: jest.fn().mockResolvedValue(registry) },
        spaces: { spacesService: { getSpaceId: () => SPACE_ID } },
      }),
    } as unknown as RouteDependencies);
  });

  afterEach(async () => {
    await shutdownInferenceTracerProvider();
    contextManager.disable();
    context.disable();
  });

  describe('tracing', () => {
    it('exports a root span for the call with the execute_tool span as its child', async () => {
      const response = await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(response.status).toBe(200);
      const spans = await getSpans();
      expect(spans.map(({ name }) => name).sort()).toEqual([
        `execute_tool ${BUILTIN_TOOL_ID}`,
        `tools/call ${BUILTIN_TOOL_ID}`,
      ]);

      const rootSpan = findSpan(spans, `tools/call ${BUILTIN_TOOL_ID}`);
      const toolSpan = findSpan(spans, `execute_tool ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.parentSpanContext).toBeUndefined();
      expect(rootSpan.kind).toBe(SpanKind.SERVER);
      expect(rootSpan.status.code).not.toBe(SpanStatusCode.ERROR);
      expect(rootSpan.attributes[MCP_METHOD_NAME_ATTR]).toBe('tools/call');
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIToolName]).toBe(BUILTIN_TOOL_ID);
      expect(toolSpan.spanContext().traceId).toBe(rootSpan.spanContext().traceId);
      expect(toolSpan.parentSpanContext?.spanId).toBe(rootSpan.spanContext().spanId);
      expect(toolSpan.attributes[TOOL_CALL_SOURCE_ATTR]).toBe('mcp');
    });

    it('routes the spans to the Agent Builder data stream of the space', async () => {
      await callTool(BUILTIN_TOOL_MCP_NAME);

      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.resource.attributes).toMatchObject({
        'data_stream.dataset': 'agent_builder',
        [DATA_STREAM_NAMESPACE_ATTR]: SPACE_ID,
      });
    });

    it('leaves the root span out of the readers that select spans by GenAI operation', async () => {
      await callTool(BUILTIN_TOOL_MCP_NAME);

      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIOperationName]).toBeUndefined();
    });

    it('records who made the call when user data is included', async () => {
      await callTool(BUILTIN_TOOL_MCP_NAME);

      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.attributes).toMatchObject({
        [UserAttributes.UserId]: USER_PROFILE_UID,
        [UserAttributes.UserName]: 'jane',
        [UserAttributes.UserEmail]: 'jane@example.com',
        [UserAttributes.UserFullName]: 'Jane Doe',
        [API_KEY_ID_ATTR]: 'key-id',
        [API_KEY_NAME_ATTR]: 'claude-code-key',
        [USER_AGENT_ORIGINAL_ATTR]: USER_AGENT,
      });
    });

    it('records only a hashed user and anonymizes a custom tool by default', async () => {
      settings = { [AGENT_BUILDER_TRACING_ENABLED_SETTING_ID]: true };

      await callTool(CUSTOM_TOOL_MCP_NAME);

      const spans = await getSpans();
      expect(spans.map(({ name }) => name).sort()).toEqual([
        'execute_tool custom',
        'tools/call custom',
      ]);
      const rootSpan = findSpan(spans, 'tools/call custom');
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIToolName]).toBe('custom');
      expect(rootSpan.attributes[UserAttributes.UserHash]).toBe(toHashedId(USER_PROFILE_UID));
      const recordedAttributes = Object.keys(rootSpan.attributes);
      for (const userDataAttribute of [
        UserAttributes.UserId,
        UserAttributes.UserName,
        UserAttributes.UserEmail,
        UserAttributes.UserFullName,
        API_KEY_ID_ATTR,
        API_KEY_NAME_ATTR,
        USER_AGENT_ORIGINAL_ATTR,
      ]) {
        expect(recordedAttributes).not.toContain(userDataAttribute);
      }
    });

    it('names the span after the tool id rather than the MCP name of the tool', async () => {
      await callTool(CUSTOM_TOOL_MCP_NAME);

      const rootSpan = findSpan(await getSpans(), `tools/call ${CUSTOM_TOOL_ID}`);
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIToolName]).toBe(CUSTOM_TOOL_ID);
    });

    it('marks the root span as failed when the tool returns only error results', async () => {
      execute.mockResolvedValue({ results: errorResults });

      const response = await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(JSON.parse(response.payload as string).result.isError).toBeUndefined();
      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).toBe(SpanStatusCode.ERROR);
      expect(rootSpan.attributes['error.type']).toBe('tool_error');
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIToolCallResult]).toBe(
        JSON.stringify(errorResults)
      );
    });

    it('marks the root span as failed when the tool throws', async () => {
      execute.mockRejectedValue(new Error('boom'));

      await callTool(BUILTIN_TOOL_MCP_NAME);

      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).toBe(SpanStatusCode.ERROR);
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIToolCallResult]).toContain('boom');
    });

    it('marks the root span as failed when the arguments are rejected before the tool runs', async () => {
      await callTool(BUILTIN_TOOL_MCP_NAME, { query: 42 });

      expect(execute).not.toHaveBeenCalled();
      const spans = await getSpans();
      expect(spans).toHaveLength(1);
      expect(spans[0].name).toBe(`tools/call ${BUILTIN_TOOL_ID}`);
      expect(spans[0].status.code).toBe(SpanStatusCode.ERROR);
    });

    it('records a call to a tool that does not exist without naming it', async () => {
      await callTool('no_such_tool');

      expect(execute).not.toHaveBeenCalled();
      const spans = await getSpans();
      expect(spans).toHaveLength(1);
      expect(spans[0].name).toBe('tools/call');
      expect(spans[0].attributes[GenAISemanticConventions.GenAIToolName]).toBeUndefined();
      expect(spans[0].status.code).toBe(SpanStatusCode.ERROR);
      expect(spans[0].attributes[UserAttributes.UserId]).toBe(USER_PROFILE_UID);
    });

    it('marks the root span as failed when the request is rejected by the transport', async () => {
      const response = await callMcp(toolCallBody(BUILTIN_TOOL_MCP_NAME), {
        accept: 'text/html',
      });

      expect(response.status).toBe(406);
      expect(execute).not.toHaveBeenCalled();
      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).toBe(SpanStatusCode.ERROR);
    });

    it('strips the failure details when tool details are excluded', async () => {
      settings[AGENT_BUILDER_TRACING_TOOL_DETAILS_SETTING_ID] = false;
      execute.mockResolvedValue({ results: errorResults });

      await callTool(BUILTIN_TOOL_MCP_NAME);

      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).toBe(SpanStatusCode.ERROR);
      expect(rootSpan.attributes[GenAISemanticConventions.GenAIToolCallResult]).toBeUndefined();
    });

    it('still records the call when the caller cannot be resolved', async () => {
      jest.mocked(coreStart.security.authc.getCurrentUser).mockImplementation(() => {
        throw new Error('no user');
      });

      const response = await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(response.status).toBe(200);
      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).not.toBe(SpanStatusCode.ERROR);
      expect(rootSpan.attributes[UserAttributes.UserId]).toBeUndefined();
    });

    it('exports nothing when tracing is disabled', async () => {
      settings[AGENT_BUILDER_TRACING_ENABLED_SETTING_ID] = false;

      const response = await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(response.status).toBe(200);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await getSpans()).toEqual([]);
    });

    it('does not trace requests other than tool calls', async () => {
      const response = await callMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

      expect(response.status).toBe(200);
      expect(await getSpans()).toEqual([]);
    });

    it('marks the root span as failed when the client closes the request before the result', async () => {
      const { pendingResponse, closeRequest } = await callToolThatNeverReturns();

      closeRequest();
      await pendingResponse;

      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).toBe(SpanStatusCode.ERROR);
      expect(rootSpan.attributes[UserAttributes.UserId]).toBe(USER_PROFILE_UID);
    });
  });

  describe('audit logging', () => {
    it('logs the tool, the client, the duration and the outcome of a successful call', async () => {
      await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(logMcpToolCall).toHaveBeenCalledTimes(1);
      expect(logMcpToolCall).toHaveBeenCalledWith(expect.anything(), {
        toolId: BUILTIN_TOOL_ID,
        userAgent: USER_AGENT,
        durationMs: expect.any(Number),
        outcome: 'success',
      });
    });

    it('logs the call when tracing is disabled', async () => {
      settings[AGENT_BUILDER_TRACING_ENABLED_SETTING_ID] = false;

      await callTool(CUSTOM_TOOL_MCP_NAME);

      expect(logMcpToolCall).toHaveBeenCalledTimes(1);
      expect(logMcpToolCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ toolId: CUSTOM_TOOL_ID, outcome: 'success' })
      );
    });

    it('logs a failure when the tool returns only error results', async () => {
      execute.mockResolvedValue({ results: errorResults });

      await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(logMcpToolCall).toHaveBeenCalledWith(expect.anything(), {
        toolId: BUILTIN_TOOL_ID,
        userAgent: USER_AGENT,
        durationMs: expect.any(Number),
        outcome: 'failure',
      });
    });

    it('logs a failure when the tool throws', async () => {
      execute.mockRejectedValue(new Error('boom'));

      await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(logMcpToolCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ toolId: BUILTIN_TOOL_ID, outcome: 'failure' })
      );
    });

    it('logs a failure when the arguments are rejected before the tool runs', async () => {
      await callTool(BUILTIN_TOOL_MCP_NAME, { query: 42 });

      expect(execute).not.toHaveBeenCalled();
      expect(logMcpToolCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ toolId: BUILTIN_TOOL_ID, outcome: 'failure' })
      );
    });

    it('logs a failure without a tool id when the tool does not exist', async () => {
      await callTool('no_such_tool');

      expect(logMcpToolCall).toHaveBeenCalledTimes(1);
      expect(logMcpToolCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ toolId: undefined, outcome: 'failure' })
      );
    });

    it('logs a failure when the request is rejected by the transport', async () => {
      await callMcp(toolCallBody(BUILTIN_TOOL_MCP_NAME), { accept: 'text/html' });

      expect(logMcpToolCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ toolId: BUILTIN_TOOL_ID, outcome: 'failure' })
      );
    });

    it('logs a failure when the call fails before the tool is looked up', async () => {
      listTools.mockRejectedValue(new Error('registry unavailable'));

      const response = await callTool(BUILTIN_TOOL_MCP_NAME);

      expect(response.status).toBe(500);
      expect(logMcpToolCall).toHaveBeenCalledTimes(1);
      expect(logMcpToolCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ toolId: undefined, outcome: 'failure' })
      );
    });

    it('logs an unknown outcome when the client closes the request before the result', async () => {
      const { request, pendingResponse, closeRequest } = await callToolThatNeverReturns();

      closeRequest();
      const response = await pendingResponse;

      expect(response.status).toBe(499);
      expect(logMcpToolCall).toHaveBeenCalledTimes(1);
      expect(logMcpToolCall).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ toolId: BUILTIN_TOOL_ID, outcome: 'unknown' })
      );
    });

    it('logs a success when the client closes the request once the result is known', async () => {
      const { request, pendingResponse, closeRequest, finishCallerLookup } =
        await callToolAndHoldCallerLookup();

      closeRequest();
      finishCallerLookup();
      const response = await pendingResponse;

      expect(response.status).toBe(200);
      expect(logMcpToolCall).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ toolId: BUILTIN_TOOL_ID, outcome: 'success' })
      );
      const rootSpan = findSpan(await getSpans(), `tools/call ${BUILTIN_TOOL_ID}`);
      expect(rootSpan.status.code).not.toBe(SpanStatusCode.ERROR);
    });

    it('does not log requests other than tool calls', async () => {
      await callMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

      expect(logMcpToolCall).not.toHaveBeenCalled();
    });
  });
});
