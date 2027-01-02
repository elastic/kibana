/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type {
  ScopedRunnerRunToolsParams,
  AgentBuilderToolEvent,
  ToolHandlerFn,
  HooksServiceStart,
  AfterToolCallHookContext,
} from '@kbn/agent-builder-server';
import type { ScopedRunnerRunInternalToolParams } from '@kbn/agent-builder-server/runner';
import { getToolResultId } from '@kbn/agent-builder-server/tools/utils';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { createAttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { ConfirmationStatus, AgentPromptType } from '@kbn/agent-builder-common/agents/prompts';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import type { CreateScopedRunnerDepsMock, MockedTool, ToolRegistryMock } from '../../../test_utils';
import {
  createScopedRunnerDepsMock,
  createMockedTool,
  createMockedExecutableTool,
  createToolRegistryMock,
} from '../../../test_utils';
import type { AnalyticsService } from '../../../telemetry';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  initInferenceTracerProvider,
  shutdownInferenceTracerProvider,
} from '@kbn/inference-tracing';
import { TOOL_CALL_SOURCE_ATTR } from '../../../tracing/attributes';
import { RunnerManager } from './runner';
import { createSkillLoadLog, forkContextForAgentRun, forkContextForToolRun } from './utils';
import { runTool, runInternalTool } from './run_tool';
import {
  ToolResultType,
  isNonInteractiveDeclinedResult,
} from '@kbn/agent-builder-common/tools/tool_result';
import {
  HookLifecycle,
  AgentExecutionMode,
  ConversationOriginType,
  ToolOrigin,
  ToolType,
} from '@kbn/agent-builder-common';

jest.mock('@kbn/agent-builder-server/tools/utils', () => ({
  ...jest.requireActual('@kbn/agent-builder-server/tools/utils'),
  getToolResultId: jest.fn(),
}));

const getToolResultIdMock = getToolResultId as jest.MockedFn<typeof getToolResultId>;

describe('runTool', () => {
  let runnerDeps: CreateScopedRunnerDepsMock;
  let runnerManager: RunnerManager;
  let registry: ToolRegistryMock;
  let tool: MockedTool;
  let toolHandler: jest.MockedFunction<ToolHandlerFn>;
  let hooksRunMock: jest.MockedFunction<HooksServiceStart['run']>;

  beforeEach(() => {
    runnerDeps = createScopedRunnerDepsMock();
    runnerManager = new RunnerManager(runnerDeps);
    hooksRunMock = runnerDeps.hooks.run as jest.MockedFunction<HooksServiceStart['run']>;

    getToolResultIdMock.mockReturnValue('some-result-id');

    registry = createToolRegistryMock();
    const {
      toolsService: { getRegistry },
    } = runnerDeps;
    getRegistry.mockResolvedValue(registry);

    toolHandler = jest.fn().mockReturnValue({ results: [] });

    tool = createMockedTool({});
    tool.getSchema.mockReturnValue(
      z.object({
        foo: z.string(),
      })
    );
    tool.getHandler.mockReturnValue(toolHandler);
    registry.get.mockResolvedValue(tool);
  });

  it('calls the tool registry with the expected parameters', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(registry.get).toHaveBeenCalledTimes(1);
    expect(registry.get).toHaveBeenCalledWith(params.toolId);
  });

  it('throws if the tool parameters do not match the schema', async () => {
    tool.getSchema.mockReturnValue(
      z.object({
        bar: z.string(),
      })
    );

    registry.get.mockResolvedValue(tool);

    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    await expect(
      runTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      })
    ).rejects.toThrow(/Tool test-tool was called with invalid parameters/);
  });

  it('calls the tool handler with the expected parameters', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(toolHandler).toHaveBeenCalledTimes(1);
    expect(toolHandler).toHaveBeenCalledWith(params.toolParams, expect.any(Object));
  });

  it('truncates the parameters not defined on the schema', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar', extra: true },
    };

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(toolHandler).toHaveBeenCalledTimes(1);
    expect(toolHandler).toHaveBeenCalledWith({ foo: 'bar' }, expect.any(Object));
  });

  it('returns the expected value', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: {
        foo: 'bar',
      },
    };

    toolHandler.mockReturnValue({
      results: [{ type: ToolResultType.other, data: { test: true, over: 9000 } }],
    });

    const results = await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(results).toEqual({
      results: [
        {
          tool_result_id: 'some-result-id',
          type: ToolResultType.other,
          data: { test: true, over: 9000 },
        },
      ],
    });
  });

  it('caps an oversized tool result before it is returned or stored', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    // Handler returns a result whose serialized size far exceeds the storage limit.
    toolHandler.mockReturnValue({
      results: [{ type: ToolResultType.other, data: { text: 'x'.repeat(3 * 1024 * 1024) } }],
    });

    const result = await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    // Returned results are replaced with a single `other` carrying the truncation notice.
    expect(result.results).toHaveLength(1);
    expect(result.results![0].type).toBe(ToolResultType.other);
    expect((result.results![0].data as { content: string }).content).toContain(
      'Tool result truncated'
    );

    // resultStore received the capped result, never the original oversized data.
    const resultStoreAdd = runnerDeps.resultStore.add as jest.MockedFunction<
      typeof runnerDeps.resultStore.add
    >;
    expect(resultStoreAdd).toHaveBeenCalledTimes(1);
    const stored = resultStoreAdd.mock.calls[0][0];
    expect(stored.results).toHaveLength(1);
    expect((stored.results[0].data as { content: string }).content).toContain(
      'Tool result truncated'
    );
  });

  it.each([
    { origin: 'made through MCP', source: 'mcp' as const },
    { origin: 'made through the API', source: 'user' as const },
    { origin: 'whose results are not stored', source: 'agent' as const, storeResults: false },
    { origin: 'made by another tool', source: 'agent' as const, nested: true },
  ])(
    'does not cap or keep the results of calls $origin',
    async ({ source, storeResults, nested }) => {
      const bigData = { text: 'x'.repeat(3 * 1024 * 1024) };
      toolHandler.mockReturnValue({ results: [{ type: ToolResultType.other, data: bigData }] });
      const parentManager = nested
        ? runnerManager.createChild(
            forkContextForToolRun({
              parentContext: runnerManager.context,
              toolId: 'outer-tool',
              source: 'agent',
            })
          )
        : runnerManager;

      const result = await runInternalTool({
        toolExecutionParams: {
          tool,
          toolParams: { foo: 'bar' },
          source,
          storeResults,
        },
        parentManager,
      });

      expect(result.results![0].data).toEqual(bigData);
      expect(runnerDeps.resultStore.add).not.toHaveBeenCalled();
    }
  );

  it('caps oversized results for calls of an agent run by a tool', async () => {
    toolHandler.mockReturnValue({
      results: [{ type: ToolResultType.other, data: { text: 'x'.repeat(3 * 1024 * 1024) } }],
    });
    const toolContext = forkContextForToolRun({
      parentContext: runnerManager.context,
      toolId: 'run-subagent',
      source: 'agent',
    });

    const result = await runInternalTool({
      toolExecutionParams: { tool, toolParams: { foo: 'bar' }, source: 'agent' },
      parentManager: runnerManager.createChild(
        forkContextForAgentRun({ parentContext: toolContext, agentId: 'subagent' })
      ),
    });

    expect((result.results![0].data as { content: string }).content).toContain(
      'Tool result truncated'
    );
  });

  describe('tracing', () => {
    let spanExporter: InMemorySpanExporter;

    beforeEach(() => {
      spanExporter = new InMemorySpanExporter();
      initInferenceTracerProvider({
        processors: [new SimpleSpanProcessor({ exporter: spanExporter })],
        resource: resourceFromAttributes({}),
      });
    });

    afterEach(async () => {
      await shutdownInferenceTracerProvider();
    });

    it.each(['mcp', 'agent'] as const)(
      'records a call from %s as the source on the execute_tool span',
      async (source) => {
        await runInternalTool({
          toolExecutionParams: {
            tool,
            toolParams: { foo: 'bar' },
            source,
          } as ScopedRunnerRunInternalToolParams,
          parentManager: runnerManager,
        });

        const [span] = spanExporter.getFinishedSpans();
        expect(span.name).toBe(`execute_tool ${tool.id}`);
        expect(span.attributes[TOOL_CALL_SOURCE_ATTR]).toBe(source);
      }
    );
  });

  it('exposes a context with the expected shape to the tool handler', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: {
        foo: 'bar',
      },
    };

    toolHandler.mockImplementation(() => {
      return { results: [{ type: ToolResultType.other, data: { value: 42 } }] };
    });

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(toolHandler).toHaveBeenCalledTimes(1);
    const context = toolHandler.mock.lastCall![1];

    expect(context).toEqual(
      expect.objectContaining({
        request: runnerDeps.request,
        esClient: expect.anything(),
        modelProvider: expect.anything(),
        runner: expect.anything(),
        runContext: expect.objectContaining({ runId: runnerManager.context.runId }),
      })
    );
  });

  it('exposes the tools of the run to the tool handler through its tool scope', async () => {
    const subTool = createMockedExecutableTool({
      id: 'sub-tool',
      execute: async () => ({ results: [] }),
    });
    runnerDeps.toolManager.getExecutable.mockImplementation((toolId) =>
      toolId === subTool.id ? subTool : undefined
    );
    runnerDeps.toolManager.getToolMeta.mockReturnValue({
      origin: ToolOrigin.registry,
      type: ToolType.builtin,
    });
    toolHandler.mockImplementation(async (_params, { toolScope }) => {
      const { results = [] } = await toolScope.execute({
        toolId: 'sub-tool',
        toolParams: { q: 'x' },
      });
      return { results };
    });

    await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: runnerManager,
    });

    expect(subTool.execute).toHaveBeenCalledWith({
      toolParams: { q: 'x' },
      source: 'agent',
      storeResults: false,
    });
  });

  it('records attachment changes made by the tool handler under its tool call id', async () => {
    const attachmentStateManager = createAttachmentStateManager([], {
      getTypeDefinition: () =>
        ({
          id: 'text',
          validate: (input: unknown) => ({ valid: true, data: input }),
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
        }) as unknown as AttachmentTypeDefinition,
    });
    const manager = new RunnerManager({ ...runnerDeps, attachmentStateManager });

    toolHandler.mockImplementation(async (_params, context) => {
      await context.attachments.add({ type: 'text', data: 'hello', description: 'Test' });
      return { results: [] };
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-42',
        source: 'agent',
      },
      parentManager: manager,
    });

    expect(attachmentStateManager.drainChanges()).toEqual([
      expect.objectContaining({ kind: 'added', tool_call_id: 'call-42' }),
    ]);
  });

  it('passes the run context (including agent stack) to the tool handler', async () => {
    const contextWithAgent = forkContextForAgentRun({
      agentId: 'my-agent',
      parentContext: runnerManager.context,
    });
    const managerWithAgent = new RunnerManager(runnerDeps, contextWithAgent);

    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    toolHandler.mockImplementation(() => {
      return { results: [{ type: ToolResultType.other, data: { value: 42 } }] };
    });

    await runInternalTool({
      toolExecutionParams: { ...params, tool },
      parentManager: managerWithAgent,
    });

    const context = toolHandler.mock.lastCall![1];
    expect(context.runContext.stack).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'agent', agentId: 'my-agent' })])
    );
  });

  it('exposes an event emitter to the tool handler caller can attach to using the onEvent param', async () => {
    const emittedEvents: AgentBuilderToolEvent[] = [];

    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: {
        foo: 'bar',
      },
      onEvent: (event) => {
        emittedEvents.push(event);
      },
    };

    toolHandler.mockImplementation((toolParams, { events }) => {
      events.reportProgress('some progress');
      return { results: [{ type: ToolResultType.other, data: { foo: 'bar' } }] };
    });

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(emittedEvents).toHaveLength(1);
    expect(emittedEvents[0]).toEqual({
      type: 'tool_progress',
      data: {
        message: 'some progress',
      },
    });
  });

  it('when hooks are present: beforeToolCall is called and updated toolParams are passed to the tool handler', async () => {
    hooksRunMock.mockImplementation(async (lifecycle, context) =>
      lifecycle === HookLifecycle.beforeToolCall
        ? { ...context, toolParams: { foo: 'from-beforeToolCall-hook' } }
        : context
    );

    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(hooksRunMock).toHaveBeenCalledWith(
      HookLifecycle.beforeToolCall,
      expect.objectContaining({
        toolId: 'test-tool',
        toolParams: { foo: 'bar' },
        source: 'unknown',
      })
    );
    expect(toolHandler).toHaveBeenCalledWith(
      { foo: 'from-beforeToolCall-hook' },
      expect.any(Object)
    );
  });

  it('when hooks are present: afterToolCall is called and its return is used as the result', async () => {
    const modifiedToolReturn = {
      results: [
        {
          tool_result_id: 'some-result-id',
          type: ToolResultType.other,
          data: { from: 'afterToolCall-hook' },
        },
      ],
    };
    hooksRunMock.mockImplementation(async (lifecycle, context) =>
      lifecycle === HookLifecycle.afterToolCall
        ? { ...context, toolReturn: modifiedToolReturn }
        : context
    );

    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    toolHandler.mockReturnValue({
      results: [{ type: ToolResultType.other, data: { original: true } }],
    });

    const results = await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(results).toEqual(modifiedToolReturn);
    expect(hooksRunMock).toHaveBeenCalledWith(
      HookLifecycle.afterToolCall,
      expect.objectContaining({
        toolId: 'test-tool',
        toolReturn: expect.objectContaining({
          results: expect.arrayContaining([expect.objectContaining({ data: { original: true } })]),
        }),
        toolHandlerContext: expect.any(Object),
      })
    );
  });

  it('scopes the ES client to the run project routing expression when one is provided', async () => {
    const managerWithRouting = new RunnerManager({ ...runnerDeps, projectRouting: '_alias:*' });
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    await runTool({
      toolExecutionParams: params,
      parentManager: managerWithRouting,
    });

    expect(runnerDeps.elasticsearch.client.asScoped).toHaveBeenCalledWith(runnerDeps.request, {
      projectRouting: 'expression',
      value: '_alias:*',
    });
  });

  it('defaults the ES client to space routing when no project routing is provided', async () => {
    const params: ScopedRunnerRunToolsParams = {
      toolId: 'test-tool',
      toolParams: { foo: 'bar' },
    };

    await runTool({
      toolExecutionParams: params,
      parentManager: runnerManager,
    });

    expect(runnerDeps.elasticsearch.client.asScoped).toHaveBeenCalledWith(runnerDeps.request, {
      projectRouting: 'space',
    });
  });

  it('hands the tool an ES client with the tool timeout as request timeout when one is set', async () => {
    const scopedClient = elasticsearchServiceMock.createScopedClusterClient();
    runnerDeps.elasticsearch.client.asScoped.mockReturnValue(scopedClient);
    const managerWithTimeout = new RunnerManager({ ...runnerDeps, toolTimeoutMs: 180_000 });

    await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: managerWithTimeout,
    });

    const { esClient } = toolHandler.mock.calls[0][1];
    expect(esClient.asCurrentUser).toBe(scopedClient.asCurrentUser.child.mock.results[0].value);
    expect(scopedClient.asCurrentUser.child).toHaveBeenCalledWith({ requestTimeout: 180_000 });
  });

  it('hands the tool the scoped ES client as is when no tool timeout is set', async () => {
    const scopedClient = elasticsearchServiceMock.createScopedClusterClient();
    runnerDeps.elasticsearch.client.asScoped.mockReturnValue(scopedClient);

    await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: runnerManager,
    });

    const { esClient } = toolHandler.mock.calls[0][1];
    expect(esClient).toBe(scopedClient);
  });

  it('exposes the tool timeout on the handler context', async () => {
    const managerWithTimeout = new RunnerManager({ ...runnerDeps, toolTimeoutMs: 180_000 });

    await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: managerWithTimeout,
    });

    expect(toolHandler.mock.calls[0][1].toolTimeoutMs).toBe(180_000);
  });

  it('lets a tool replace the space limit and names that source when it times out', async () => {
    toolHandler.mockReturnValue(new Promise(() => {}));
    tool.getTimeoutOverride = jest
      .fn()
      .mockResolvedValue({ timeoutMs: 10, label: 'workflow settings.timeout (5m)' });
    const managerWithTimeout = new RunnerManager({ ...runnerDeps, toolTimeoutMs: 180_000 });

    const result = await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: managerWithTimeout,
    });

    expect(tool.getTimeoutOverride).toHaveBeenCalledWith({ defaultTimeoutMs: 180_000 });
    expect(toolHandler.mock.calls[0][1].toolTimeoutMs).toBe(10);
    expect(result.results).toEqual([
      expect.objectContaining({
        type: ToolResultType.error,
        data: {
          message: expect.stringContaining('(workflow settings.timeout (5m))'),
          metadata: { timeout_ms: 10, timeout_source: 'workflow settings.timeout (5m)' },
        },
      }),
    ]);
  });

  it('does not ask a tool for a timeout override while the limit is off', async () => {
    tool.getTimeoutOverride = jest.fn();

    await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: runnerManager,
    });

    expect(tool.getTimeoutOverride).not.toHaveBeenCalled();
  });

  it('fails the call with an error naming the setting when the handler outlives the tool timeout', async () => {
    toolHandler.mockReturnValue(new Promise(() => {}));
    const managerWithTimeout = new RunnerManager({ ...runnerDeps, toolTimeoutMs: 10 });

    const result = await runTool({
      toolExecutionParams: { toolId: 'test-tool', toolParams: { foo: 'bar' } },
      parentManager: managerWithTimeout,
    });

    expect(result.results).toEqual([
      expect.objectContaining({
        type: ToolResultType.error,
        data: {
          message: expect.stringContaining('timed out after 0.01s (agentBuilder:toolTimeout)'),
          metadata: { timeout_ms: 10, timeout_source: 'agentBuilder:toolTimeout' },
        },
      }),
    ]);
  });
});

describe('runInternalTool - confirmation policy', () => {
  let runnerDeps: CreateScopedRunnerDepsMock;
  let runnerManager: RunnerManager;
  let tool: MockedTool;
  let toolHandler: jest.MockedFunction<ToolHandlerFn>;

  beforeEach(() => {
    runnerDeps = createScopedRunnerDepsMock();
    runnerManager = new RunnerManager(runnerDeps);

    (getToolResultId as jest.Mock).mockReturnValue('some-result-id');

    toolHandler = jest.fn().mockReturnValue({ results: [] });

    tool = createMockedTool({});
    tool.getSchema.mockReturnValue(
      z.object({
        foo: z.string(),
      })
    );
    tool.getHandler.mockReturnValue(toolHandler);
  });

  describe('when source is "agent"', () => {
    it('should prompt user when confirmation.askUser is "once" and unprompted', async () => {
      tool.confirmation = { askUser: 'once' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.unprompted,
      });

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-123',
        source: 'agent',
      };

      const result = await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(result).toHaveProperty('prompt');
      expect(result.prompt).toEqual(
        expect.objectContaining({
          type: AgentPromptType.confirmation,
          id: 'tools.test-tool.confirmation',
        })
      );
      expect(toolHandler).not.toHaveBeenCalled();
    });

    it('should prompt user when confirmation.askUser is "always" and unprompted', async () => {
      tool.confirmation = { askUser: 'always' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.unprompted,
      });

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-456',
        source: 'agent',
      };

      const result = await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(result).toHaveProperty('prompt');
      expect(result.prompt).toEqual(
        expect.objectContaining({
          type: AgentPromptType.confirmation,
          id: 'tools.test-tool.confirmation.call-456',
        })
      );
      expect(toolHandler).not.toHaveBeenCalled();
    });

    it('auto-declines a pre-call confirmation instead of prompting when interactivity is off', async () => {
      runnerDeps.interactivity = { enabled: false };
      tool.confirmation = { askUser: 'always' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.unprompted,
      });

      const result = await runInternalTool({
        toolExecutionParams: {
          tool,
          toolParams: { foo: 'bar' },
          toolCallId: 'call-non-interactive',
          source: 'agent',
        },
        parentManager: new RunnerManager(runnerDeps),
      });

      expect(result.prompt).toBeUndefined();
      const [declinedResult] = result.results ?? [];
      expect(declinedResult.type).toBe(ToolResultType.error);
      expect((declinedResult.data as { message: string }).message).toContain(
        'non-interactive mode'
      );
      // Tagged so text-only consumers can report the declined prompt without parsing the message.
      expect(isNonInteractiveDeclinedResult(declinedResult)).toBe(true);
      expect(toolHandler).not.toHaveBeenCalled();
    });

    it('returns an on-demand handler prompt when interactivity is on', async () => {
      toolHandler.mockReturnValue({
        prompt: { type: AgentPromptType.confirmation, id: 'handler-prompt' },
      });

      const result = await runInternalTool({
        toolExecutionParams: {
          tool,
          toolParams: { foo: 'bar' },
          toolCallId: 'call-on-demand-interactive',
          source: 'agent',
        },
        parentManager: runnerManager,
      });

      expect(result.prompt).toEqual(
        expect.objectContaining({ type: AgentPromptType.confirmation, id: 'handler-prompt' })
      );
    });

    it('passes toolParams and toolHandlerContext to getConfirmation', async () => {
      const getConfirmation = jest.fn().mockResolvedValue({
        title: 'Confirm',
        message: 'Proceed?',
      });
      tool.confirmation = { askUser: 'always', getConfirmation };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.unprompted,
      });

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-789',
        source: 'agent',
      };

      await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(getConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          toolParams: { foo: 'bar' },
          context: expect.objectContaining({
            attachments: runnerDeps.attachmentStateManager,
            request: runnerDeps.request,
            spaceId: expect.any(String),
          }),
        })
      );
    });

    it('should execute tool when confirmation status is accepted', async () => {
      tool.confirmation = { askUser: 'once' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.accepted,
      });

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-123',
        source: 'agent',
      };

      await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(toolHandler).toHaveBeenCalledTimes(1);
    });

    it('should return error when confirmation status is rejected', async () => {
      tool.confirmation = { askUser: 'once' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.rejected,
      });

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-123',
        source: 'agent',
      };

      const result = await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(result).toHaveProperty('results');
      expect(result.results).toHaveLength(1);
      expect(result.results![0]).toEqual(
        expect.objectContaining({
          type: ToolResultType.error,
        })
      );
      expect(toolHandler).not.toHaveBeenCalled();
    });

    it('should skip confirmation when confirmation.askUser is "never"', async () => {
      tool.confirmation = { askUser: 'never' };

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-123',
        source: 'agent',
      };

      await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(runnerDeps.promptManager.getConfirmationStatus).not.toHaveBeenCalled();
      expect(toolHandler).toHaveBeenCalledTimes(1);
    });

    it('should skip confirmation when confirmation is undefined', async () => {
      tool.confirmation = undefined;

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-123',
        source: 'agent',
      };

      await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(runnerDeps.promptManager.getConfirmationStatus).not.toHaveBeenCalled();
      expect(toolHandler).toHaveBeenCalledTimes(1);
    });
  });

  describe('when source is not "agent"', () => {
    it('should skip confirmation regardless of policy', async () => {
      tool.confirmation = { askUser: 'always' };

      const params: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-123',
        source: 'user',
      };

      await runInternalTool({
        toolExecutionParams: params,
        parentManager: runnerManager,
      });

      expect(runnerDeps.promptManager.getConfirmationStatus).not.toHaveBeenCalled();
      expect(toolHandler).toHaveBeenCalledTimes(1);
    });
  });

  describe('"once" vs "always" mode', () => {
    it('should use the same confirmation ID for multiple calls in "once" mode', async () => {
      tool.confirmation = { askUser: 'once' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.unprompted,
      });

      const params1: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source: 'agent',
      };

      const params2: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'baz' },
        toolCallId: 'call-2',
        source: 'agent',
      };

      const result1 = await runInternalTool({
        toolExecutionParams: params1,
        parentManager: runnerManager,
      });

      const result2 = await runInternalTool({
        toolExecutionParams: params2,
        parentManager: runnerManager,
      });

      // Both should have the same confirmation ID (base ID without toolCallId)
      expect(result1.prompt?.id).toBe('tools.test-tool.confirmation');
      expect(result2.prompt?.id).toBe('tools.test-tool.confirmation');
    });

    it('should use different confirmation IDs for multiple calls in "always" mode', async () => {
      tool.confirmation = { askUser: 'always' };
      runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.unprompted,
      });

      const params1: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source: 'agent',
      };

      const params2: ScopedRunnerRunInternalToolParams = {
        tool,
        toolParams: { foo: 'baz' },
        toolCallId: 'call-2',
        source: 'agent',
      };

      const result1 = await runInternalTool({
        toolExecutionParams: params1,
        parentManager: runnerManager,
      });

      const result2 = await runInternalTool({
        toolExecutionParams: params2,
        parentManager: runnerManager,
      });

      // Each should have a different confirmation ID (includes toolCallId)
      expect(result1.prompt?.id).toBe('tools.test-tool.confirmation.call-1');
      expect(result2.prompt?.id).toBe('tools.test-tool.confirmation.call-2');
    });
  });
});

describe('runInternalTool - telemetry', () => {
  let runnerDeps: CreateScopedRunnerDepsMock;
  let runnerManager: RunnerManager;
  let tool: MockedTool;
  let toolHandler: jest.MockedFunction<ToolHandlerFn>;
  let analyticsService: jest.Mocked<
    Pick<AnalyticsService, 'reportToolCallSuccess' | 'reportToolCallError'>
  >;

  beforeEach(() => {
    runnerDeps = createScopedRunnerDepsMock();

    analyticsService = {
      reportToolCallSuccess: jest.fn(),
      reportToolCallError: jest.fn(),
    };
    (runnerDeps as any).analyticsService = analyticsService;

    runnerManager = new RunnerManager(runnerDeps);

    (getToolResultId as jest.Mock).mockReturnValue('some-result-id');

    toolHandler = jest.fn().mockReturnValue({
      results: [{ type: ToolResultType.other, data: { value: 42 } }],
    });

    tool = createMockedTool({});
    tool.getSchema.mockReturnValue(z.object({ foo: z.string() }));
    tool.getHandler.mockReturnValue(toolHandler);
  });

  it('reports a success event for a standard tool return', async () => {
    toolHandler.mockReturnValue({
      results: [
        { type: ToolResultType.other, data: { hello: true } },
        { type: ToolResultType.other, data: { foo: 'bar' } },
      ],
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledTimes(1);
    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        toolId: tool.id,
        toolCallId: 'call-1',
        source: 'agent',
        resultTypes: [ToolResultType.other, ToolResultType.other],
        duration: expect.any(Number),
      })
    );
    expect(analyticsService.reportToolCallError).not.toHaveBeenCalled();
  });

  it('reports the size of the results the tool returned', async () => {
    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    const [report] = analyticsService.reportToolCallSuccess.mock.calls[0];
    expect(report.resultTruncated).toBe(false);
    expect(report.resultBytes).toBeGreaterThan(0);
    expect(report.resultBytes).toBeLessThan(1024);
  });

  it('reports the original size and types of results cut by the storage limit', async () => {
    const originalLength = 3 * 1024 * 1024;
    toolHandler.mockReturnValue({
      results: [{ type: ToolResultType.text, data: { content: 'x'.repeat(originalLength) } }],
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    const [report] = analyticsService.reportToolCallSuccess.mock.calls[0];
    expect(report.resultTruncated).toBe(true);
    expect(report.resultBytes).toBeGreaterThan(originalLength);
    expect(report.resultTypes).toEqual([ToolResultType.text]);
  });

  it.each(['mcp', 'user'] as const)('reports no size for %s calls', async (source) => {
    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source,
      },
      parentManager: runnerManager,
    });

    const [report] = analyticsService.reportToolCallSuccess.mock.calls[0];
    expect(report.resultBytes).toBeUndefined();
    expect(report.resultTruncated).toBeUndefined();
  });

  it('reports an error event when all results are of type error', async () => {
    toolHandler.mockReturnValue({
      results: [
        { type: ToolResultType.error, data: { message: 'something went wrong' } },
        { type: ToolResultType.error, data: { message: 'another error' } },
      ],
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-2',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(analyticsService.reportToolCallError).toHaveBeenCalledTimes(1);
    expect(analyticsService.reportToolCallError).toHaveBeenCalledWith(
      expect.objectContaining({
        toolId: tool.id,
        toolCallId: 'call-2',
        source: 'agent',
        errorType: 'tool_error',
        errorMessage: 'something went wrong',
        duration: expect.any(Number),
      })
    );
    expect(analyticsService.reportToolCallSuccess).not.toHaveBeenCalled();
  });

  it('reports a success event when only some results are errors', async () => {
    toolHandler.mockReturnValue({
      results: [
        { type: ToolResultType.error, data: { message: 'partial error' } },
        { type: ToolResultType.other, data: { ok: true } },
      ],
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-3',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledTimes(1);
    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        resultTypes: [ToolResultType.error, ToolResultType.other],
      })
    );
    expect(analyticsService.reportToolCallError).not.toHaveBeenCalled();
    expect(analyticsService.reportToolCallError).not.toHaveBeenCalled();
  });

  it('does not report telemetry for HITL (prompt) returns', async () => {
    toolHandler.mockReturnValue({
      prompt: {
        type: AgentPromptType.confirmation,
        id: 'some-prompt-id',
        message: 'please confirm',
      },
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-4',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(analyticsService.reportToolCallSuccess).not.toHaveBeenCalled();
    expect(analyticsService.reportToolCallError).not.toHaveBeenCalled();
  });

  it('does not report telemetry when analyticsService is not available', async () => {
    (runnerDeps as any).analyticsService = undefined;
    const manager = new RunnerManager(runnerDeps);

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-5',
        source: 'agent',
      },
      parentManager: manager,
    });

    expect(analyticsService.reportToolCallSuccess).not.toHaveBeenCalled();
    expect(analyticsService.reportToolCallError).not.toHaveBeenCalled();
  });

  it('extracts agentId from the run context stack', async () => {
    const contextWithAgent = forkContextForAgentRun({
      agentId: 'my-custom-agent',
      parentContext: runnerManager.context,
    });
    const managerWithAgent = new RunnerManager(runnerDeps, contextWithAgent);

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-6',
        source: 'agent',
      },
      parentManager: managerWithAgent,
    });

    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'my-custom-agent',
      })
    );
  });

  it('passes undefined agentId when no agent is in the context stack', async () => {
    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-7',
        source: 'user',
      },
      parentManager: runnerManager,
    });

    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: undefined,
        origin: undefined,
      })
    );
  });

  it('extracts the conversation origin from the run context stack', async () => {
    const contextWithAgent = forkContextForAgentRun({
      agentId: 'my-custom-agent',
      origin: ConversationOriginType.Slack,
      parentContext: runnerManager.context,
    });
    const managerWithAgent = new RunnerManager(runnerDeps, contextWithAgent);

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-origin-success',
        source: 'agent',
      },
      parentManager: managerWithAgent,
    });

    toolHandler.mockReturnValue({
      results: [{ type: ToolResultType.error, data: { message: 'nope' } }],
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-origin-error',
        source: 'agent',
      },
      parentManager: managerWithAgent,
    });

    expect(analyticsService.reportToolCallSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ origin: ConversationOriginType.Slack })
    );
    expect(analyticsService.reportToolCallError).toHaveBeenCalledWith(
      expect.objectContaining({ origin: ConversationOriginType.Slack })
    );
  });

  it('reports an error event when the tool handler throws', async () => {
    toolHandler.mockImplementation(() => {
      throw new Error('handler exploded');
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-8',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(analyticsService.reportToolCallError).toHaveBeenCalledTimes(1);
    expect(analyticsService.reportToolCallError).toHaveBeenCalledWith(
      expect.objectContaining({
        toolId: tool.id,
        toolCallId: 'call-8',
        source: 'agent',
        errorType: 'tool_error',
        errorMessage: 'handler exploded',
        duration: expect.any(Number),
      })
    );
    expect(analyticsService.reportToolCallSuccess).not.toHaveBeenCalled();
  });

  it('does not let telemetry failure affect tool execution and logs a warning', async () => {
    analyticsService.reportToolCallSuccess.mockImplementation(() => {
      throw new Error('telemetry boom');
    });

    const result = await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-9',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(result).toHaveProperty('results');
    expect(result.results).toHaveLength(1);
    expect(runnerDeps.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to report tool call telemetry')
    );
  });

  it('includes the duration in the telemetry event', async () => {
    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-10',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    const { duration } = analyticsService.reportToolCallSuccess.mock.calls[0][0];
    expect(typeof duration).toBe('number');
    expect(duration).toBeGreaterThanOrEqual(0);
  });
});

describe('runInternalTool - sub-agent HITL blocking', () => {
  let runnerDeps: CreateScopedRunnerDepsMock;
  let tool: MockedTool;
  let toolHandler: jest.MockedFunction<ToolHandlerFn>;

  beforeEach(() => {
    runnerDeps = createScopedRunnerDepsMock();

    (getToolResultId as jest.Mock).mockReturnValue('some-result-id');

    toolHandler = jest.fn().mockReturnValue({ results: [] });

    tool = createMockedTool({});
    tool.getSchema.mockReturnValue(
      z.object({
        foo: z.string(),
      })
    );
    tool.getHandler.mockReturnValue(toolHandler);
  });

  it('returns error result instead of confirmation prompt when interactivity is disabled', async () => {
    runnerDeps.executionMode = AgentExecutionMode.standalone;
    runnerDeps.interactivity = { enabled: false };
    const runnerManager = new RunnerManager(runnerDeps);

    tool.confirmation = { askUser: 'always' };
    runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
      status: ConfirmationStatus.unprompted,
    });

    const result = await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-1',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(result).toHaveProperty('results');
    expect(result.results).toHaveLength(1);
    expect(result.results![0].type).toBe(ToolResultType.error);
    expect(result.results![0].data).toEqual(
      expect.objectContaining({ message: expect.stringContaining('non-interactive mode') })
    );
    expect(isNonInteractiveDeclinedResult(result.results![0])).toBe(true);
    expect(toolHandler).not.toHaveBeenCalled();
  });

  it('returns error result instead of on-demand prompt when interactivity is disabled', async () => {
    runnerDeps.executionMode = AgentExecutionMode.standalone;
    runnerDeps.interactivity = { enabled: false };
    const runnerManager = new RunnerManager(runnerDeps);

    toolHandler.mockReturnValue({
      prompt: {
        type: AgentPromptType.confirmation,
        id: 'some-prompt-id',
        message: 'please confirm',
      },
    });

    const result = await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-2',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(result).toHaveProperty('results');
    expect(result.results).toHaveLength(1);
    expect(result.results![0].type).toBe(ToolResultType.error);
    expect(result.results![0].data).toEqual(
      expect.objectContaining({ message: expect.stringContaining('non-interactive mode') })
    );
    expect(isNonInteractiveDeclinedResult(result.results![0])).toBe(true);
  });

  it('allows HITL prompts when executionMode is undefined', async () => {
    const runnerManager = new RunnerManager(runnerDeps);

    tool.confirmation = { askUser: 'always' };
    runnerDeps.promptManager.getConfirmationStatus.mockReturnValue({
      status: ConfirmationStatus.unprompted,
    });

    const result = await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-3',
        source: 'agent',
      },
      parentManager: runnerManager,
    });

    expect(result).toHaveProperty('prompt');
    expect(result.prompt).toEqual(
      expect.objectContaining({
        type: AgentPromptType.confirmation,
      })
    );
  });
});

describe('runInternalTool - skill loads', () => {
  let runnerDeps: CreateScopedRunnerDepsMock;
  let tool: MockedTool;
  let toolHandler: jest.MockedFunction<ToolHandlerFn>;

  beforeEach(() => {
    runnerDeps = createScopedRunnerDepsMock();

    (getToolResultId as jest.Mock).mockReturnValue('some-result-id');

    toolHandler = jest.fn().mockReturnValue({ results: [] });

    tool = createMockedTool({});
    tool.getSchema.mockReturnValue(z.object({ foo: z.string() }));
    tool.getHandler.mockReturnValue(toolHandler);
  });

  it('records a skill the tool handler loads under its tool call id', async () => {
    const skillLoads = createSkillLoadLog();
    const manager = new RunnerManager({ ...runnerDeps, skillLoads });

    toolHandler.mockImplementation(async (_params, context) => {
      context.skillLoads.record('skill-1');
      return { results: [] };
    });

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-42',
        source: 'agent',
      },
      parentManager: manager,
    });

    expect(skillLoads.drain()).toEqual([{ skill_id: 'skill-1', tool_call_id: 'call-42' }]);
  });

  it('records a skill an afterToolCall hook loads under the id of the tool call it ran after', async () => {
    const skillLoads = createSkillLoadLog();
    const manager = new RunnerManager({ ...runnerDeps, skillLoads });

    (runnerDeps.hooks.run as jest.MockedFunction<HooksServiceStart['run']>).mockImplementation(
      async (lifecycle, context) => {
        if (lifecycle === HookLifecycle.afterToolCall) {
          (context as AfterToolCallHookContext).toolHandlerContext.skillLoads.record('skill-1');
        }
        return context;
      }
    );

    await runInternalTool({
      toolExecutionParams: {
        tool,
        toolParams: { foo: 'bar' },
        toolCallId: 'call-42',
        source: 'agent',
      },
      parentManager: manager,
    });

    expect(skillLoads.drain()).toEqual([{ skill_id: 'skill-1', tool_call_id: 'call-42' }]);
  });
});
