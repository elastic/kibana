/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Overwrite, type Command } from '@langchain/langgraph';
import type {
  BrowserApiToolMetadata,
  CompactionSummary,
  DynamicToolDefinition,
  PreExecutionWorkflowStep,
  ToolCallStep,
} from '@kbn/agent-builder-common';
import {
  AgentExecutionMode,
  ChatEventType,
  ConversationAccessControlMode,
  ConversationOriginType,
  ConversationParentRelation,
  ConversationRoundStatus,
  ConversationRoundStepType,
  EventActorType,
  HookLifecycle,
  ToolOrigin,
  createAskUserQuestionStep,
  platformCoreTools,
} from '@kbn/agent-builder-common';
import { AgentPromptType } from '@kbn/agent-builder-common/agents/prompts';
import { ToolManagerToolType } from '@kbn/agent-builder-server/runner';
import type { ExecutableToolWithOrigin } from '@kbn/agent-builder-server/runner/tool_manager';

import { createAgentHandlerContextMock } from '../../../test_utils/runner';
import { createEmptyConversation, createRound } from '../../../test_utils/conversations';
import { createMockedExecutableTool } from '../../../test_utils/tools';

import { getRecursionLimit, runDefaultAgentMode } from './run_chat_agent';
import {
  addRoundCompleteEvent,
  prepareConversation,
  selectTools,
  selectSkills,
  extractRound,
  getPendingTurn,
  createPreExecutionSteps,
} from './utils';
import { createAgentGraph } from './graph';
import { RunNoticeEvents } from './run_notice_events';
import { registerInternalTools } from './tools/register_internal_tools';
import { createExecuteDynamicTool } from './tools/execute_dynamic_tool';
import { createListDynamicTools } from './tools/list_dynamic_tools';
import { createGetDynamicToolSchema } from './tools/get_dynamic_tool_schema';
import { visibleNoticeEvents } from './utils/context_coverage';
import { createPromptFactory } from './prompts';
import { createImageResolver } from './utils/image_resolver';
import { AttachmentDynamicTools } from './utils/dynamic_tools/attachment_dynamic_tools';
import { SkillDynamicTools } from './utils/dynamic_tools/skill_dynamic_tools';
import { RunTracker } from './run_tracker';
import { CycleHookRuntime } from './cycle_hooks/cycle_hook_runtime';
import { steps as nodeNames } from './constants';
import { applyStepUpdates, stepUpdates } from './step_state';
import { createRootStateChunkEvent } from '../../../test_utils/graph_stream';
import {
  attachmentEventFixture,
  skillLoadedEventFixture,
  timelineFromRounds,
} from '../../../test_utils/timeline';
import type { StateType } from './state';

// the real fold, so resume tests exercise the actual pending-turn detection
const { getPendingTurn: realGetPendingTurn } = jest.requireActual('./utils/conversation_turn');

jest.mock('./utils', () => ({
  prepareConversation: jest.fn(),
  selectSkills: jest.fn().mockResolvedValue([]),
  selectTools: jest.fn(),
  extractRound: jest.fn(),
  getPendingTurn: jest.fn(() => undefined),
  createPreExecutionSteps: jest.fn(() => []),
  addRoundCompleteEvent: jest.fn(() => (source$: any) => source$),
}));

jest.mock('./tools/register_internal_tools', () => ({
  registerInternalTools: jest.fn(),
}));

jest.mock('./tools/execute_dynamic_tool', () => ({
  createExecuteDynamicTool: jest.fn(() => ({ id: 'execute_dynamic_tool' })),
}));

jest.mock('./tools/list_dynamic_tools', () => ({
  createListDynamicTools: jest.fn(() => ({ id: 'list_dynamic_tools' })),
}));

jest.mock('./tools/get_dynamic_tool_schema', () => ({
  createGetDynamicToolSchema: jest.fn(() => ({ id: 'get_dynamic_tool_schema' })),
}));

// the real coverage, with the attachment events' visibility mockable per test
jest.mock('./utils/context_coverage', () => {
  const actual = jest.requireActual('./utils/context_coverage');
  return { ...actual, visibleNoticeEvents: jest.fn(actual.visibleNoticeEvents) };
});

jest.mock('./utils/image_resolver', () => ({
  createImageResolver: jest.fn(() => jest.fn()),
}));

// One instance per run; `mock`-prefixed so the hoisted factory below may close over it.
const mockAttachmentDynamicTools = {
  prepare: jest.fn().mockResolvedValue(undefined),
  get: jest.fn(),
  unannouncedDefinitions: jest.fn().mockResolvedValue([]),
  sync: jest.fn(),
};
jest.mock('./utils/dynamic_tools/attachment_dynamic_tools', () => ({
  AttachmentDynamicTools: jest.fn(() => mockAttachmentDynamicTools),
}));

// One instance per run, as above.
const mockSkillDynamicTools = {
  prepare: jest.fn().mockResolvedValue(undefined),
  get: jest.fn(),
  restore: jest.fn().mockResolvedValue(undefined),
  loadedSkillIds: jest.fn().mockReturnValue([]),
  sync: jest.fn(),
};
jest.mock('./utils/dynamic_tools/skill_dynamic_tools', () => ({
  SkillDynamicTools: jest.fn(() => mockSkillDynamicTools),
}));

jest.mock('./prompts', () => ({
  createPromptFactory: jest.fn(() => ({})),
}));

jest.mock('./graph', () => ({
  createAgentGraph: jest.fn(),
}));

jest.mock('./convert_graph_events', () => ({
  convertGraphEvents: jest.fn(() => (source$: any) => source$),
}));

const prepareConversationMock = prepareConversation as jest.MockedFn<typeof prepareConversation>;
const selectToolsMock = selectTools as jest.MockedFn<typeof selectTools>;
const selectSkillsMock = selectSkills as jest.MockedFn<typeof selectSkills>;
const extractRoundMock = extractRound as jest.MockedFn<typeof extractRound>;
const getPendingTurnMock = getPendingTurn as jest.MockedFn<typeof getPendingTurn>;
const createPreExecutionStepsMock = createPreExecutionSteps as jest.MockedFn<
  typeof createPreExecutionSteps
>;
const createAgentGraphMock = createAgentGraph as jest.MockedFn<typeof createAgentGraph>;
const addRoundCompleteEventMock = addRoundCompleteEvent as jest.MockedFn<
  typeof addRoundCompleteEvent
>;
const createPromptFactoryMock = createPromptFactory as jest.MockedFn<typeof createPromptFactory>;
const registerInternalToolsMock = registerInternalTools as jest.MockedFn<
  typeof registerInternalTools
>;
const createImageResolverMock = createImageResolver as jest.MockedFn<typeof createImageResolver>;

describe('runDefaultAgentMode', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createPreExecutionStepsMock.mockReturnValue([]);
  });

  it('adds static and dynamic tools to the toolManager', async () => {
    const context = createAgentHandlerContextMock();

    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector' },
      chatModel: {} as any,
    } as any);

    context.toolManager.getToolIdMapping.mockReturnValue(new Map());

    getPendingTurnMock.mockReturnValue(undefined);

    const staticTools: ExecutableToolWithOrigin[] = [
      { ...createMockedExecutableTool({ id: 'static-tool-1' }), origin: ToolOrigin.registry },
    ];
    selectToolsMock.mockResolvedValue({ staticTools });

    prepareConversationMock.mockResolvedValue({
      timeline: [],
      nextInput: { message: 'hello', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);

    extractRoundMock.mockResolvedValue(
      createRound({
        id: 'round-1',
      })
    );

    createAgentGraphMock.mockReturnValue({
      streamEvents: jest.fn(() => []),
    } as any);

    const browserApiTools: BrowserApiToolMetadata[] = [
      {
        id: 'browser-tool-1',
        description: 'browser tool',
        schema: { type: 'object', properties: {} },
      },
    ];

    await runDefaultAgentMode(
      {
        nextInput: { message: 'hello' },
        agentConfiguration: { tools: [] } as any,
        browserApiTools,
      },
      context
    );

    expect(context.toolManager.addTools).toHaveBeenCalledTimes(3);

    // the dynamic tool system tools are bound first, ahead of a configured tool whose id maps to
    // one of their names
    expect(createExecuteDynamicTool).toHaveBeenCalledWith({ toolManager: context.toolManager });
    expect(createListDynamicTools).toHaveBeenCalledWith({ toolManager: context.toolManager });
    expect(createGetDynamicToolSchema).toHaveBeenCalledWith({ toolManager: context.toolManager });
    expect(context.toolManager.addTools).toHaveBeenNthCalledWith(1, {
      type: ToolManagerToolType.executable,
      tools: [
        { id: 'execute_dynamic_tool' },
        { id: 'list_dynamic_tools' },
        { id: 'get_dynamic_tool_schema' },
      ],
      logger: context.logger,
    });
    // Then the static tools (executable tools + browser API tools)
    expect(context.toolManager.addTools).toHaveBeenNthCalledWith(2, {
      type: ToolManagerToolType.executable,
      tools: staticTools,
      logger: context.logger,
    });
    expect(context.toolManager.addTools).toHaveBeenNthCalledWith(3, {
      type: ToolManagerToolType.browser,
      tools: [{ ...browserApiTools[0], origin: ToolOrigin.internal }],
    });

    // Dynamic tools are synced afterwards, behind execute_dynamic_tool: the tools of the skills
    // loaded in earlier rounds
    expect(mockSkillDynamicTools.sync).toHaveBeenCalledWith(context.toolManager);
    expect(mockSkillDynamicTools.sync.mock.invocationCallOrder[0]).toBeGreaterThan(
      context.toolManager.addTools.mock.invocationCallOrder[2]
    );
    // then the tools bound to the active attachments
    expect(mockAttachmentDynamicTools.sync).toHaveBeenCalledWith(context.toolManager);
    expect(mockAttachmentDynamicTools.sync.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockSkillDynamicTools.sync.mock.invocationCallOrder[0]
    );
  });

  it('configures the tool-result length guardrail budget on the toolManager', async () => {
    const context = createAgentHandlerContextMock();

    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector' },
      chatModel: {} as any,
    } as any);

    context.toolManager.getToolIdMapping.mockReturnValue(new Map());

    getPendingTurnMock.mockReturnValue(undefined);

    selectToolsMock.mockResolvedValue({ staticTools: [] });

    prepareConversationMock.mockResolvedValue({
      timeline: [],
      nextInput: { message: 'hello', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);

    extractRoundMock.mockResolvedValue(
      createRound({
        id: 'round-1',
      })
    );

    createAgentGraphMock.mockReturnValue({
      streamEvents: jest.fn(() => []),
    } as any);

    await runDefaultAgentMode(
      {
        nextInput: { message: 'hello' },
        agentConfiguration: { tools: [] } as any,
      },
      context
    );

    expect(context.toolManager.setMaxToolResultTokens).toHaveBeenCalledWith(20_000);
  });

  it('seeds workflow context as a step while keeping the user-authored input clean', async () => {
    const context = createAgentHandlerContextMock();
    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector', connectorId: 'current-connector' },
      chatModel: {},
    } as any);
    context.toolManager.getToolIdMapping.mockReturnValue(new Map());
    getPendingTurnMock.mockReturnValue(undefined);
    selectToolsMock.mockResolvedValue({ staticTools: [] });
    prepareConversationMock.mockResolvedValue({
      timeline: [],
      nextInput: { message: 'user task', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);
    extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
    createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);
    const preExecutionWorkflow = {
      model_context: '<system_update>hydrated context</system_update>',
      workflow_context: {
        'nightshift.semantic_memory.recall': {
          version: 1,
          data: { recalled_ids: ['memory-1', 'memory-2'] },
        },
      },
    };
    const preExecutionWorkflowStep: PreExecutionWorkflowStep = {
      type: ConversationRoundStepType.preExecutionWorkflow,
      ...preExecutionWorkflow,
    };
    createPreExecutionStepsMock.mockReturnValue([preExecutionWorkflowStep]);
    (context.hooks.run as jest.Mock).mockImplementation(
      async (lifecycle: HookLifecycle, hookContext: any) =>
        lifecycle === HookLifecycle.beforeAgent
          ? {
              ...hookContext,
              preExecutionWorkflow,
            }
          : hookContext
    );

    await runDefaultAgentMode(
      {
        nextInput: { message: 'user task' },
        agentConfiguration: { tools: [] } as any,
      },
      context
    );

    expect(createPromptFactoryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        processedConversation: expect.objectContaining({
          nextInput: { message: 'user task', attachments: [] },
        }),
      })
    );
    expect(createPreExecutionStepsMock).toHaveBeenCalledWith(
      expect.objectContaining({ preExecutionWorkflow })
    );
    const command = createAgentGraphMock.mock.results[0].value.streamEvents.mock.calls[0][0];
    expect(command.update.steps).toEqual(new Overwrite([preExecutionWorkflowStep]));
    const roundStarted = (context.events.emit as jest.Mock).mock.calls
      .map(([event]) => event)
      .find((event) => event.type === ChatEventType.roundStarted);
    expect(roundStarted.data.input).toEqual({ message: 'user task' });
    expect(context.hooks.run).toHaveBeenCalledWith(
      HookLifecycle.afterExecution,
      expect.objectContaining({ connectorId: 'current-connector' })
    );
  });

  describe('plugin skill id filtering', () => {
    const setupBase = async (context: ReturnType<typeof createAgentHandlerContextMock>) => {
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map());
      getPendingTurnMock.mockReturnValue(undefined);
      selectToolsMock.mockResolvedValue({ staticTools: [] });
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);
    };

    it('passes all plugin skill ids to selectSkills when no skill_ids override is set', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      context.plugins.resolveSkillIds.mockResolvedValue(['skill-a', 'skill-b', 'skill-c']);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [], plugin_ids: ['plugin-1'] } as any,
        },
        context
      );

      expect(selectSkillsMock).toHaveBeenCalledWith(
        expect.objectContaining({ additionalSkillIds: ['skill-a', 'skill-b', 'skill-c'] })
      );
    });

    it('filters plugin skill ids to the override list when skill_ids override is set', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      context.plugins.resolveSkillIds.mockResolvedValue(['skill-a', 'skill-b', 'skill-c']);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [], plugin_ids: ['plugin-1'] } as any,
          configurationOverrides: { skill_ids: ['skill-a', 'skill-c'] },
        },
        context
      );

      expect(selectSkillsMock).toHaveBeenCalledWith(
        expect.objectContaining({ additionalSkillIds: ['skill-a', 'skill-c'] })
      );
    });

    it('passes an empty list to selectSkills when no plugin skill ids match the override', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      context.plugins.resolveSkillIds.mockResolvedValue(['skill-a', 'skill-b']);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [], plugin_ids: ['plugin-1'] } as any,
          configurationOverrides: { skill_ids: ['skill-c'] },
        },
        context
      );

      expect(selectSkillsMock).toHaveBeenCalledWith(
        expect.objectContaining({ additionalSkillIds: [] })
      );
    });

    it("resolves connector skills from the agent's connector ids", async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      context.connectorSkills.resolveSkillIds.mockResolvedValue(['platform.connectors.github']);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [], connector_ids: ['gh-1', 'pd-1'] } as any,
        },
        context
      );

      expect(context.connectorSkills.resolveSkillIds).toHaveBeenCalledWith(['gh-1', 'pd-1']);
      expect(selectSkillsMock).toHaveBeenCalledWith(
        expect.objectContaining({ additionalSkillIds: ['platform.connectors.github'] })
      );
    });

    it('passes plugin and connector skill ids together', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      context.plugins.resolveSkillIds.mockResolvedValue(['skill-a']);
      context.connectorSkills.resolveSkillIds.mockResolvedValue(['platform.connectors.github']);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: {
            tools: [],
            plugin_ids: ['plugin-1'],
            connector_ids: ['gh-1'],
          } as any,
        },
        context
      );

      expect(selectSkillsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          additionalSkillIds: ['skill-a', 'platform.connectors.github'],
        })
      );
    });

    it('filters connector skill ids to the override list when skill_ids override is set', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      context.connectorSkills.resolveSkillIds.mockResolvedValue([
        'platform.connectors.github',
        'platform.connectors.pagerduty',
      ]);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [], connector_ids: ['gh-1', 'pd-1'] } as any,
          configurationOverrides: { skill_ids: ['platform.connectors.pagerduty'] },
        },
        context
      );

      expect(selectSkillsMock).toHaveBeenCalledWith(
        expect.objectContaining({ additionalSkillIds: ['platform.connectors.pagerduty'] })
      );
    });
  });

  describe('attachment_tools capability', () => {
    const setupBase = (context: ReturnType<typeof createAgentHandlerContextMock>) => {
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map());
      getPendingTurnMock.mockReturnValue(undefined);
      selectToolsMock.mockResolvedValue({ staticTools: [] });
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);
    };

    it('passes the resolved "off" value to selectTools', async () => {
      const context = createAgentHandlerContextMock();
      setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: {
            tools: [],
            capabilities: { attachment_tools: { enabled: false } },
          },
        },
        context
      );

      expect(selectToolsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          capabilities: { attachmentTools: false, apiTools: true, bashTool: true },
        })
      );
    });

    it('passes "on" to selectTools when the agent has no capabilities', async () => {
      const context = createAgentHandlerContextMock();
      setupBase(context);

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } },
        context
      );

      expect(selectToolsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          capabilities: { attachmentTools: true, apiTools: true, bashTool: true },
        })
      );
    });
  });

  describe('connector prompt flags', () => {
    const run = async ({
      connectorIds,
      staticToolIds,
    }: {
      connectorIds?: string[];
      staticToolIds: string[];
    }) => {
      const context = createAgentHandlerContextMock();
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map());
      getPendingTurnMock.mockReturnValue(undefined);
      selectToolsMock.mockResolvedValue({
        staticTools: staticToolIds.map((id) => ({ id })),
      } as any);
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [], connector_ids: connectorIds },
        },
        context
      );

      return createPromptFactoryMock.mock.calls[0][0];
    };

    it('reports assigned connectors and a selected sml_search', async () => {
      const params = await run({
        connectorIds: ['c1'],
        staticToolIds: [platformCoreTools.smlSearch],
      });

      expect(params.connectorsAssigned).toBe(true);
      expect(params.smlSearchSelected).toBe(true);
    });

    it('reports no connectors when connector_ids is missing and no sml_search when it is not selected', async () => {
      const params = await run({ staticToolIds: [] });

      expect(params.connectorsAssigned).toBe(false);
      expect(params.smlSearchSelected).toBe(false);
    });
  });

  describe('threaded roundId', () => {
    const setupBase = async (context: ReturnType<typeof createAgentHandlerContextMock>) => {
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map());
      getPendingTurnMock.mockReturnValue(undefined);
      selectToolsMock.mockResolvedValue({ staticTools: [] });
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);
    };

    it('uses the caller-provided roundId when threaded from the execution runner', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          roundId: 'preminted-round-id',
        },
        context
      );

      expect(addRoundCompleteEventMock).toHaveBeenCalledWith(
        expect.objectContaining({ roundId: 'preminted-round-id' })
      );
    });

    it('mints its own roundId when the caller does not provide one (legacy path)', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
        },
        context
      );

      const call = addRoundCompleteEventMock.mock.calls[0][0];
      expect(typeof call.roundId).toBe('string');
      expect(call.roundId).not.toBe('preminted-round-id');
      // UUID v4 format sanity: 36 chars with dashes at expected positions.
      expect(call.roundId).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe('conversation metadata updates from tools', () => {
    const setupBase = async (context: ReturnType<typeof createAgentHandlerContextMock>) => {
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map());
      getPendingTurnMock.mockReturnValue(undefined);
      selectToolsMock.mockResolvedValue({ staticTools: [] });
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);
    };

    const updaterPassedToTools = () =>
      registerInternalToolsMock.mock.calls[0][0].updateConversationMetadata;

    it('attributes a templated conversation metadata patch to the agent and its execution', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          conversation: createEmptyConversation({ id: 'conv-1', template_id: 'tmpl-1' }),
          agentId: 'agent-1',
          // The execution record id: never the form persisted on conversation events.
          executionId: '0f7a2c1e-4b7d-4c1a-9e3b-2d5f6a7b8c9d',
          roundId: 'round-1',
        },
        context
      );

      const updateConversationMetadata = updaterPassedToTools();
      expect(updateConversationMetadata).toBeDefined();
      await updateConversationMetadata!({ status: 'open' });

      // Stamped with the round's timeline execution id, which the lifecycle events also carry.
      expect(context.conversationClient.patchMetadata).toHaveBeenCalledWith(
        'conv-1',
        { status: 'open' },
        {
          source: 'execution',
          activity: {
            actor: { type: 'agent', id: 'agent-1' },
            execution_id: 'round-1::execution',
          },
        }
      );
    });

    it('offers no metadata updater when the conversation has no template', async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          conversation: createEmptyConversation({ id: 'conv-1' }),
          agentId: 'agent-1',
        },
        context
      );

      expect(updaterPassedToTools()).toBeUndefined();
      expect(context.conversationClient.patchMetadata).not.toHaveBeenCalled();
    });

    it("renders the conversation's own metadata outside a thread", async () => {
      const context = createAgentHandlerContextMock();
      await setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          conversation: createEmptyConversation({
            id: 'conv-1',
            template_id: 'tmpl-1',
            metadata: { severity: 'high' },
          }),
          agentId: 'agent-1',
        },
        context
      );

      expect(prepareConversationMock).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'tmpl-1', metadata: { severity: 'high' } })
      );
    });

    it("renders the parent's metadata in a thread, without a way to update it", async () => {
      const context = createAgentHandlerContextMock();
      context.parentConversation = createEmptyConversation({
        id: 'parent-1',
        template_id: 'tmpl-1',
        metadata: { severity: 'high' },
      });
      await setupBase(context);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          conversation: createEmptyConversation({
            id: 'thread-1',
            parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
          }),
          agentId: 'agent-1',
        },
        context
      );

      expect(prepareConversationMock).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'tmpl-1', metadata: { severity: 'high' } })
      );
      expect(updaterPassedToTools()).toBeUndefined();
      expect(registerInternalToolsMock.mock.calls[0][0].conversationTemplate).toBeUndefined();
      expect(createPromptFactoryMock.mock.calls[0][0].conversationMetadataWritable).toBe(false);
    });
  });

  it('passes the access control of the conversation to the after-execution hooks', async () => {
    const context = createAgentHandlerContextMock();
    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector' },
      chatModel: {} as any,
    } as any);
    context.toolManager.getToolIdMapping.mockReturnValue(new Map());
    getPendingTurnMock.mockReturnValue(undefined);
    selectToolsMock.mockResolvedValue({ staticTools: [] });
    prepareConversationMock.mockResolvedValue({
      timeline: [],
      nextInput: { message: 'hello', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);
    extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
    createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);
    const accessControl = { access_mode: ConversationAccessControlMode.Public, entries: [] };

    await runDefaultAgentMode(
      {
        nextInput: { message: 'hello' },
        agentConfiguration: { tools: [] } as any,
        conversation: createEmptyConversation({ id: 'conv-1', access_control: accessControl }),
      },
      context
    );

    expect(context.hooks.run).toHaveBeenCalledWith(
      HookLifecycle.afterExecution,
      expect.objectContaining({
        conversationId: 'conv-1',
        conversationAccessControl: accessControl,
      })
    );
  });

  it('passes an image resolver built from the attachment state manager to the prompt factory', async () => {
    const context = createAgentHandlerContextMock();
    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector' },
      chatModel: {} as any,
    } as any);
    context.toolManager.getToolIdMapping.mockReturnValue(new Map());
    getPendingTurnMock.mockReturnValue(undefined);
    selectToolsMock.mockResolvedValue({ staticTools: [] });
    prepareConversationMock.mockResolvedValue({
      timeline: [],
      nextInput: { message: 'hello', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);
    extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
    createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);

    await runDefaultAgentMode(
      {
        nextInput: { message: 'hello' },
        agentConfiguration: { tools: [] } as any,
      },
      context
    );

    expect(createImageResolverMock).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentStateManager: context.attachmentStateManager })
    );
    expect(createPromptFactoryMock.mock.calls[0][0].imageResolver).toBe(
      createImageResolverMock.mock.results[0].value
    );
  });

  describe('round_interrupted', () => {
    const setup = () => {
      const context = createAgentHandlerContextMock();
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector', connectorId: 'connector-1' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map());
      (context.attachmentStateManager.getAll as jest.Mock).mockReturnValue([]);
      getPendingTurnMock.mockReturnValue(undefined);
      selectToolsMock.mockResolvedValue({ staticTools: [] });
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      return context;
    };

    it('emits round_interrupted with the steps so far when the graph stream errors', async () => {
      const context = setup();
      const failure = new Error('llm exploded');
      const toolCallStep: ToolCallStep = {
        type: ConversationRoundStepType.toolCall,
        tool_call_id: 'call-1',
        tool_id: 'my_tool',
        params: {},
        results: [],
        progression: [],
      };
      createAgentGraphMock.mockReturnValue({
        streamEvents: jest.fn(() => ({
          async *[Symbol.asyncIterator]() {
            // The research node records a tool call before the run blows up: LangGraph streams the
            // state after that super-step as a root `values` chunk.
            yield createRootStateChunkEvent('default-agent-builder-agent', {
              steps: applyStepUpdates([], [stepUpdates.appendToolCall(toolCallStep)]),
              toolRenderState: { 'call-1': { toolName: 'my_tool', kind: 'server' } },
            });
            // progress observed by the tool manager's emitter, never drained by the graph
            const emit = context.toolManager.setEventEmitter.mock.calls[0][0];
            emit({
              type: ChatEventType.toolProgress,
              data: { tool_call_id: 'call-1', tool_id: 'my_tool', message: 'halfway' },
            } as any);
            throw failure;
          },
        })),
      } as any);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          roundId: 'round-1',
        },
        context
      );
      // `extractRound` is mocked, so the handler returns before the (async) stream fails.
      await new Promise((resolve) => setImmediate(resolve));

      const emitted = (context.events.emit as jest.Mock).mock.calls.map(([event]) => event);
      const interrupted = emitted.find((event) => event.type === ChatEventType.roundInterrupted);
      expect(interrupted).toBeDefined();
      expect(interrupted.data).toMatchObject({
        round_id: 'round-1',
        input: { message: 'hello' },
        attachments: [],
        steps: [
          expect.objectContaining({
            tool_call_id: 'call-1',
            results: [],
            progression: [{ message: 'halfway' }],
          }),
        ],
      });
      expect(interrupted.data.summary.time_to_last_token).toBeGreaterThanOrEqual(0);
      expect(interrupted.data.summary.model_usage).toMatchObject({ connector_id: 'connector-1' });
      // it is the last event of the stream, after every event of the run
      expect(emitted[emitted.length - 1]).toBe(interrupted);
      expect(emitted.map((event) => event.type)).toContain(ChatEventType.roundStarted);
    });

    it('does not emit round_interrupted when the run completes', async () => {
      const context = setup();
      createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      const types = (context.events.emit as jest.Mock).mock.calls.map(([event]) => event.type);
      expect(types).not.toContain(ChatEventType.roundInterrupted);
    });

    it('still surfaces the original error when the summary cannot be built', async () => {
      const context = setup();
      (context.attachmentStateManager.getAll as jest.Mock).mockImplementation(() => {
        throw new Error('state manager broken');
      });
      createAgentGraphMock.mockReturnValue({
        streamEvents: jest.fn(() => ({
          async *[Symbol.asyncIterator]() {
            throw new Error('llm exploded');
          },
        })),
      } as any);

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      const types = (context.events.emit as jest.Mock).mock.calls.map(([event]) => event.type);
      expect(types).not.toContain(ChatEventType.roundInterrupted);
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to build round_interrupted summary')
      );
    });
  });

  describe('graph wiring', () => {
    const setup = () => {
      const context = createAgentHandlerContextMock();
      jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
        connector: { name: 'test-connector', connectorId: 'connector-1' },
        chatModel: {} as any,
      } as any);
      context.toolManager.getToolIdMapping.mockReturnValue(new Map([['my_tool', 'my.tool']]));
      selectToolsMock.mockResolvedValue({ staticTools: [] });
      prepareConversationMock.mockResolvedValue({
        timeline: [],
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);
      extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
      const streamEvents = jest.fn(() => []);
      createAgentGraphMock.mockReturnValue({ streamEvents } as any);
      return { context, streamEvents };
    };

    const initialCommand = (streamEvents: jest.Mock): Command<unknown, Partial<StateType>> =>
      streamEvents.mock.calls[0][0];
    const streamOptions = (
      streamEvents: jest.Mock
    ): { streamMode?: string; configurable?: Record<string, unknown> } =>
      (streamEvents.mock.calls[0] as unknown[])[1] as ReturnType<typeof streamOptions>;

    it('hands the tracker and the todo state manager to the graph', async () => {
      const { context, streamEvents } = setup();

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      const graphParams = createAgentGraphMock.mock.calls[0][0];
      expect(graphParams.toolExecutionBuffer).toBeInstanceOf(RunTracker);
      // the root `on_chain_stream` chunks must carry the full state (see `RunTracker`)
      expect(streamOptions(streamEvents).streamMode).toBe('values');
      // a sub-agent run must not inherit the checkpoint namespace of the parent node it runs in
      expect(streamOptions(streamEvents).configurable).toStrictEqual({ checkpoint_ns: '' });
      // fresh run: starts at init with no pending calls
      const command = initialCommand(streamEvents);
      expect(command.goto).toEqual([nodeNames.init]);
      expect(command.update).not.toHaveProperty('pendingToolCallIds');
      expect(command.update).toMatchObject({ cycleLimit: 30, steps: new Overwrite([]) });
    });

    it('links the incoming attachments to the user message and hands the run events to the graph', async () => {
      const { context } = setup();
      (context.attachmentStateManager.drainChanges as jest.Mock).mockReturnValueOnce([
        { kind: 'added', attachment_id: 'a1', attachment_type: 'text', current_version: 1 },
      ]);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          roundId: 'round-1',
        },
        context
      );

      expect(createAgentGraphMock.mock.calls[0][0].runNoticeEvents).toBeInstanceOf(RunNoticeEvents);
      expect(createPromptFactoryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          processedConversation: expect.objectContaining({
            nextInput: expect.objectContaining({
              attachment_events: [
                expect.objectContaining({
                  trigger_event_id: 'round-1::user_message',
                  execution_id: 'round-1::execution',
                  data: expect.objectContaining({ source: 'chat_input', format: 2 }),
                }),
              ],
            }),
          }),
        })
      );
    });

    it('uses an external actor for the incoming attachments when the round has an origin', async () => {
      const { context } = setup();
      (context.attachmentStateManager.drainChanges as jest.Mock).mockReturnValueOnce([
        { kind: 'added', attachment_id: 'a1', attachment_type: 'text', current_version: 1 },
      ]);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'from slack' },
          agentConfiguration: { tools: [] } as any,
          roundId: 'round-1',
          origin: {
            type: ConversationOriginType.Slack,
            external_conversation_id: 'team:T123/channel:C123/thread:1',
            author: { id: 'U123', username: 'jane' },
          },
          author: { id: 'U123', username: 'jane' },
        },
        context
      );

      const [{ processedConversation }] = createPromptFactoryMock.mock.calls[0];
      expect(processedConversation.nextInput.attachment_events?.[0].actor).toEqual({
        type: EventActorType.external,
        id: 'U123',
        username: 'jane',
        origin: { type: ConversationOriginType.Slack },
      });
    });

    it('starts the cycle hooks before the tool setup and hands the runtime to the graph', async () => {
      const { context } = setup();
      const start = jest.spyOn(CycleHookRuntime.prototype, 'start');
      const getHandler = jest.fn(() => undefined);
      (context.hooks.listCycleHooks as jest.Mock).mockReturnValue([{ id: 'memory', getHandler }]);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          agentConfiguration: { tools: [] } as any,
          agentId: 'agent-1',
          executionId: 'exec-1',
        },
        context
      );

      expect(getHandler).toHaveBeenCalledTimes(1);
      expect(getHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          request: context.request,
          spaceId: context.spaceId,
          agent: expect.objectContaining({ id: 'agent-1' }),
          execution: expect.objectContaining({ id: 'exec-1', resumed: false }),
          input: { message: 'hello', attachments: [] },
          conversation: expect.objectContaining({ events: [], executions: [] }),
        })
      );
      // created and started before the tools are selected, so a 'first' hook overlaps the setup
      expect(getHandler.mock.invocationCallOrder[0]).toBeLessThan(
        selectToolsMock.mock.invocationCallOrder[0]
      );
      expect(createAgentGraphMock.mock.calls[0][0].cycleHooks).toBeInstanceOf(CycleHookRuntime);
      // the early calls get the summary the first model call will use (none stored here)
      expect(start).toHaveBeenCalledWith([], undefined);
      start.mockRestore();
    });

    it("tells the cycle hooks the external conversation the run's conversation continues", async () => {
      const { context } = setup();
      const getHandler = jest.fn(() => undefined);
      (context.hooks.listCycleHooks as jest.Mock).mockReturnValue([{ id: 'memory', getHandler }]);
      const origin = { external_conversation_id: 'slack:T1:C1:1700000000.000100' };

      await runDefaultAgentMode(
        {
          nextInput: { message: 'hello' },
          conversation: createEmptyConversation({ id: 'conv-1', origin }),
          agentConfiguration: { tools: [] } as any,
          agentId: 'agent-1',
        },
        context
      );

      expect(getHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          conversation: expect.objectContaining({ id: 'conv-1', origin }),
        })
      );
    });

    it('closes the cycle hook runtime once the round is extracted, before the post-round hooks', async () => {
      const close = jest.spyOn(CycleHookRuntime.prototype, 'close');
      const { context } = setup();

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      const runMock = context.hooks.run as jest.Mock;
      const afterExecutionCall = runMock.mock.calls.findIndex(
        ([lifecycle]) => lifecycle === HookLifecycle.afterExecution
      );
      expect(afterExecutionCall).toBeGreaterThanOrEqual(0);
      expect(close.mock.invocationCallOrder[0]).toBeGreaterThan(
        extractRoundMock.mock.invocationCallOrder[0]
      );
      expect(close.mock.invocationCallOrder[0]).toBeLessThan(
        runMock.mock.invocationCallOrder[afterExecutionCall]
      );

      close.mockRestore();
    });

    it('closes the cycle hook runtime when the run fails', async () => {
      const close = jest.spyOn(CycleHookRuntime.prototype, 'close');
      const { context } = setup();
      extractRoundMock.mockRejectedValueOnce(new Error('stream failed'));

      await expect(
        runDefaultAgentMode(
          { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
          context
        )
      ).rejects.toThrow('stream failed');

      expect(close).toHaveBeenCalledTimes(1);
      close.mockRestore();
    });

    it('also cuts the inherited abort signals for a standalone run', async () => {
      const { context, streamEvents } = setup();
      context.executionMode = AgentExecutionMode.standalone;

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      expect(streamOptions(streamEvents).configurable).toStrictEqual({
        checkpoint_ns: '',
        __pregel_abort_signals: undefined,
      });
    });

    const pausedCall: ToolCallStep = {
      type: ConversationRoundStepType.toolCall,
      tool_call_id: 'call-1',
      tool_id: 'my.tool',
      params: { q: 1 },
      results: [],
      progression: [],
    };
    const initialWorkflowStep = {
      type: ConversationRoundStepType.preExecutionWorkflow,
      model_context: '<system_update>initial context</system_update>',
    } as const;

    const pausedConversation = () =>
      createEmptyConversation({
        rounds: [
          createRound({
            id: 'round-1',
            status: ConversationRoundStatus.awaitingPrompt,
            steps: [pausedCall],
            pending_prompts: [
              { id: 'p1', type: AgentPromptType.confirmation, title: 't', message: 'm' },
            ],
          }),
        ],
      });

    it('runs a fresh round on top of a paused conversation when it does not store it', async () => {
      const { context, streamEvents } = setup();
      context.conversationAccess = 'readOnly';
      getPendingTurnMock.mockImplementation(realGetPendingTurn);

      await runDefaultAgentMode(
        {
          nextInput: { message: 'Summarize' },
          agentConfiguration: { tools: [] } as any,
          conversation: pausedConversation(),
        },
        context
      );

      expect(getPendingTurnMock).not.toHaveBeenCalled();
      const command = initialCommand(streamEvents);
      expect(command.goto).toEqual([nodeNames.init]);
      expect(command.update).not.toHaveProperty('pendingToolCallIds');
      const roundStarted = (context.events.emit as jest.Mock).mock.calls
        .map(([event]) => event)
        .find((event) => event.type === ChatEventType.roundStarted);
      expect(roundStarted.data).not.toHaveProperty('resumed');
      const { processedConversation } = createPromptFactoryMock.mock.calls[0][0];
      expect(processedConversation.resumedRoundId).toBeUndefined();
    });

    it('still requires prompt responses on a paused conversation it stores', async () => {
      const { context } = setup();
      getPendingTurnMock.mockImplementation(realGetPendingTurn);

      await expect(
        runDefaultAgentMode(
          {
            nextInput: { message: 'Summarize' },
            agentConfiguration: { tools: [] } as any,
            conversation: pausedConversation(),
          },
          context
        )
      ).rejects.toThrow(/awaiting prompt responses/);
    });

    it('starts without the stored sub-agent state and offers no metadata writes when not storing', async () => {
      const { context } = setup();
      context.conversationAccess = 'readOnly';
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        template_id: 'investigation',
        metadata: { severity: 'high' },
        state: {
          subagents: { researcher: { conversation_id: 'child-1', agent_id: 'agent-2' } },
          background_executions: {
            'bg-1': { execution_id: 'bg-1', status: 'running' },
          },
        } as never,
      });

      await runDefaultAgentMode(
        {
          nextInput: { message: 'Summarize' },
          agentConfiguration: { tools: [] } as any,
          conversation,
        },
        context
      );

      // template metadata still feeds the prompt
      expect(prepareConversationMock).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: { severity: 'high' }, templateId: 'investigation' })
      );
      const [params] = registerInternalToolsMock.mock.calls[0];
      expect(params.updateConversationMetadata).toBeUndefined();
      expect(createPromptFactoryMock.mock.calls[0][0].conversationMetadataWritable).toBe(false);
      expect(params.subagentTracker.snapshot()).toEqual({});
      expect(params.backgroundExecutionService.getPendingState()).toEqual({});
      expect(context.conversationClient.patchMetadata).not.toHaveBeenCalled();
    });

    describe('memory tools', () => {
      const memoryToolsOffered = async (accessMode: ConversationAccessControlMode) => {
        const { context } = setup();
        context.experimentalFeatures = { ...context.experimentalFeatures, memoryTools: true };
        context.contextEngine.isAvailable.mockReturnValue(true);

        await runDefaultAgentMode(
          {
            nextInput: { message: 'Who is on call?' },
            agentConfiguration: { tools: [], ai_indices: ['runbooks'] },
            conversation: createEmptyConversation({
              id: 'conversation-1',
              access_control: { access_mode: accessMode, entries: [] },
            }),
          },
          context
        );

        return {
          tools: registerInternalToolsMock.mock.calls[0][0].memoryToolsEnabled,
          prompt: createPromptFactoryMock.mock.calls[0][0].memoryToolsEnabled,
        };
      };

      it('offers them, with the prompt section, in a private conversation of an agent with an AI index', async () => {
        await expect(memoryToolsOffered(ConversationAccessControlMode.Private)).resolves.toEqual({
          tools: true,
          prompt: true,
        });
      });

      it('offers none of them, and no prompt section, in a shared conversation', async () => {
        await expect(memoryToolsOffered(ConversationAccessControlMode.Public)).resolves.toEqual({
          tools: false,
          prompt: false,
        });
      });

      it('gives recall the AI index catalog the prompt lists', async () => {
        const { context } = setup();
        context.experimentalFeatures = { ...context.experimentalFeatures, memoryTools: true };
        context.contextEngine.isAvailable.mockReturnValue(true);
        context.aiIndexResolver = jest
          .fn()
          .mockResolvedValue([{ id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks' }]);

        await runDefaultAgentMode(
          {
            nextInput: { message: 'Who is on call?' },
            agentConfiguration: { tools: [], ai_indices: ['runbooks', 'deleted'] },
          },
          context
        );

        const catalog = [
          { id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks' },
          { id: 'deleted' },
        ];
        expect(registerInternalToolsMock.mock.calls[0][0].aiIndexCatalog).toEqual(catalog);
        expect(createPromptFactoryMock.mock.calls[0][0].configuration.aiIndexCatalog).toEqual(
          catalog
        );
      });

      it('gives the after-execution hooks the resolved AI indices the caller can write memories to', async () => {
        const { context } = setup();
        context.experimentalFeatures = { ...context.experimentalFeatures, memoryTools: true };
        context.contextEngine.isAvailable.mockReturnValue(true);
        context.aiIndexResolver = jest.fn().mockResolvedValue([
          { id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks', canWriteMemories: true },
          { id: 'elastic', esqlTarget: 'sml-main', canWriteMemories: false },
          { id: 'notes', esqlTarget: 'ai-index-idx-notes' },
        ]);

        await runDefaultAgentMode(
          {
            nextInput: { message: 'Who is on call?' },
            agentConfiguration: {
              tools: [],
              ai_indices: ['runbooks', 'elastic', 'notes', 'deleted'],
            },
          },
          context
        );

        expect(context.hooks.run).toHaveBeenCalledWith(
          HookLifecycle.afterExecution,
          expect.objectContaining({ memoryWritableAiIndexIds: ['runbooks'] })
        );
      });

      it('gives the after-execution hooks no AI index while memory tools are off', async () => {
        const { context } = setup();
        context.aiIndexResolver = jest
          .fn()
          .mockResolvedValue([
            { id: 'runbooks', esqlTarget: 'ai-index-idx-runbooks', canWriteMemories: true },
          ]);

        await runDefaultAgentMode(
          {
            nextInput: { message: 'Who is on call?' },
            agentConfiguration: { tools: [], ai_indices: ['runbooks'] },
          },
          context
        );

        expect(context.aiIndexResolver).not.toHaveBeenCalled();
        expect(context.hooks.run).toHaveBeenCalledWith(
          HookLifecycle.afterExecution,
          expect.objectContaining({ memoryWritableAiIndexIds: [] })
        );
      });
    });

    it('passes the storage flags to both agent hooks', async () => {
      const { context } = setup();
      context.conversationAccess = 'readOnly';

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      for (const lifecycle of [HookLifecycle.beforeAgent, HookLifecycle.afterExecution]) {
        expect(context.hooks.run).toHaveBeenCalledWith(
          lifecycle,
          expect.objectContaining({ conversationAccess: 'readOnly' })
        );
      }
    });

    it('runs beforeAgent on resume without replacing the initial workflow step', async () => {
      const { context, streamEvents } = setup();
      (context.hooks.run as jest.Mock).mockImplementation(async (_lifecycle, hookContext) => ({
        ...hookContext,
        nextInput: { ...hookContext.nextInput, message: 'hook rewrite' },
        preExecutionWorkflow: { model_context: 'must not be seeded on resume' },
      }));
      const conversation = createEmptyConversation({
        rounds: [
          createRound({
            id: 'round-1',
            status: ConversationRoundStatus.awaitingPrompt,
            steps: [initialWorkflowStep, pausedCall],
            pending_prompts: [
              { id: 'p1', type: AgentPromptType.confirmation, title: 't', message: 'm' },
            ],
            state: {
              version: 2,
              agent: {
                current_cycle: 3,
                error_count: 0,
                nodes: [
                  {
                    step: 'execute_tool',
                    tool_call_id: 'call-1',
                    tool_id: 'my.tool',
                    tool_params: { q: 1 },
                    tool_state: undefined,
                  },
                ],
              },
            },
          }),
        ],
      });
      getPendingTurnMock.mockImplementation(realGetPendingTurn);
      (context.promptManager.dump as jest.Mock).mockReturnValue({ responses: {} });
      (context.attachmentStateManager.drainChanges as jest.Mock).mockReturnValueOnce([
        { kind: 'added', attachment_id: 'a1', attachment_type: 'text', current_version: 1 },
      ]);

      await runDefaultAgentMode(
        {
          nextInput: { prompts: { p1: { allow: true } } },
          agentConfiguration: { tools: [] } as any,
          conversation,
        },
        context
      );

      const command = initialCommand(streamEvents);
      expect(command.goto).toEqual([nodeNames.executeTool]);
      expect(command.update).toMatchObject({
        steps: new Overwrite([initialWorkflowStep, pausedCall]),
        pendingToolCallIds: ['call-1'],
        currentCycle: 3,
        researchOutcome: {
          type: 'tool_calls',
          toolCalls: [{ toolCallId: 'call-1', toolName: 'my_tool', args: { q: 1 } }],
        },
        toolRenderState: { 'call-1': { toolName: 'my_tool', kind: 'server' } },
        noticeEvents: [
          expect.objectContaining({
            trigger_event_id: 'round-1::prompt_response::1',
            data: expect.objectContaining({ source: 'chat_input' }),
          }),
        ],
      });
      expect(createPreExecutionStepsMock).not.toHaveBeenCalled();
      expect(prepareConversationMock).toHaveBeenCalledWith(
        expect.objectContaining({
          resumeAnchors: new Map([
            ['round-1::prompt_response::1', [{ type: 'tool_call', tool_call_id: 'call-1' }]],
          ]),
        })
      );
      expect(context.hooks.run).toHaveBeenCalledWith(
        HookLifecycle.beforeAgent,
        expect.objectContaining({ roundExecutionIndex: 1 })
      );
      expect(createPromptFactoryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          processedConversation: expect.objectContaining({
            nextInput: expect.objectContaining({ message: 'hook rewrite' }),
            resumedRoundId: 'round-1',
          }),
        })
      );
    });

    const storedSummary: CompactionSummary = {
      summarized_up_to: { round_id: 'round-0', tool_call_id: 'call-0' },
      summarized_round_count: 0,
      covered_round_ids: [],
      created_at: '2026-01-01T00:00:00.000Z',
      token_count: 10,
      structured_data: {
        discussion_summary: 'earlier work',
        user_intent: 'intent',
        key_topics: [],
        entities: [],
        outcomes_and_decisions: [],
        unanswered_questions: [],
        agent_actions: [],
        tool_calls_summary: [],
      },
    };

    it('passes the context-management dependencies and the previous round hints to the graph', async () => {
      const { context } = setup();
      const timeline = timelineFromRounds([
        {
          id: 'round-0',
          input: { message: 'earlier' },
          model_usage: {
            connector_id: 'connector-1',
            llm_calls: 1,
            input_tokens: 100,
            output_tokens: 1,
            last_call_input_tokens: 42,
          },
        },
      ]);
      prepareConversationMock.mockResolvedValue({
        timeline,
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
        context
      );

      const { contextManagement } = createAgentGraphMock.mock.calls[0][0];
      expect(contextManagement).toMatchObject({
        connector: { connectorId: 'connector-1' },
        resultStore: context.resultStore,
        logger: context.logger,
        previousRound: { connectorId: 'connector-1', lastCallInputTokens: 42 },
      });
      expect(contextManagement.previousRound?.terminatedAt).toEqual(expect.any(String));
      expect(contextManagement.resultTransformer).toEqual(expect.any(Function));
      expect(createPromptFactoryMock.mock.calls[0][0]).toMatchObject({
        resultStore: context.resultStore,
        logger: context.logger,
        resultTransformer: contextManagement.resultTransformer,
      });
    });

    it('seeds the stored compaction summary into a fresh run', async () => {
      const { context, streamEvents } = setup();
      const conversation = createEmptyConversation({
        rounds: [createRound({ id: 'round-0', status: ConversationRoundStatus.completed })],
        state: { compaction_summary: storedSummary },
      });

      await runDefaultAgentMode(
        { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any, conversation },
        context
      );

      const command = initialCommand(streamEvents);
      expect(command.update).toMatchObject({ compactionSummary: storedSummary });
      const tracker = createAgentGraphMock.mock.calls[0][0].toolExecutionBuffer as RunTracker;
      expect(tracker.latestState().compactionSummary).toEqual(storedSummary);
    });

    it('attributes a resumed round to its resume execution id, not the execution record', async () => {
      const { context } = setup();
      const conversation = createEmptyConversation({
        id: 'conv-1',
        template_id: 'tmpl-1',
        rounds: [
          createRound({
            id: 'round-1',
            status: ConversationRoundStatus.awaitingPrompt,
            steps: [pausedCall],
            pending_prompts: [
              { id: 'p1', type: AgentPromptType.confirmation, title: 't', message: 'm' },
            ],
            state: {
              version: 2,
              agent: {
                current_cycle: 1,
                error_count: 0,
                nodes: [
                  {
                    step: 'execute_tool',
                    tool_call_id: 'call-1',
                    tool_id: 'my.tool',
                    tool_params: { q: 1 },
                    tool_state: undefined,
                  },
                ],
              },
            },
          }),
        ],
        // The initial run and one resume are already stored: this run is the second resume.
        events: [
          { id: 'round-1::execution_started', execution_id: 'round-1::execution' },
          { id: 'round-1::execution::1::execution_started', execution_id: 'round-1::execution::1' },
        ] as any,
      });
      getPendingTurnMock.mockImplementation(realGetPendingTurn);
      (context.promptManager.dump as jest.Mock).mockReturnValue({ responses: {} });

      await runDefaultAgentMode(
        {
          nextInput: { prompts: { p1: { allow: true } } },
          agentConfiguration: { tools: [] } as any,
          conversation,
          agentId: 'agent-1',
          executionId: '0f7a2c1e-4b7d-4c1a-9e3b-2d5f6a7b8c9d',
          roundId: 'minted-for-the-resume',
        },
        context
      );

      const [params] = registerInternalToolsMock.mock.calls[0];
      await params.updateConversationMetadata!({ status: 'open' });
      expect(context.conversationClient.patchMetadata).toHaveBeenCalledWith(
        'conv-1',
        { status: 'open' },
        expect.objectContaining({
          activity: {
            actor: { type: 'agent', id: 'agent-1' },
            execution_id: 'round-1::execution::2',
          },
        })
      );
    });

    it('lets a blocking beforeAgent hook abort a resumed round', async () => {
      const { context } = setup();
      const conversation = createEmptyConversation({
        rounds: [
          createRound({
            id: 'round-1',
            status: ConversationRoundStatus.awaitingPrompt,
            steps: [pausedCall],
            pending_prompts: [
              { id: 'p1', type: AgentPromptType.confirmation, title: 't', message: 'm' },
            ],
          }),
        ],
      });
      getPendingTurnMock.mockImplementation(realGetPendingTurn);
      (context.hooks.run as jest.Mock).mockRejectedValue(new Error('blocked on resume'));

      await expect(
        runDefaultAgentMode(
          {
            nextInput: { prompts: { p1: { allow: true } } },
            agentConfiguration: { tools: [] } as any,
            conversation,
          },
          context
        )
      ).rejects.toThrow('blocked on resume');
      expect(context.hooks.run).toHaveBeenCalledWith(
        HookLifecycle.beforeAgent,
        expect.objectContaining({ roundExecutionIndex: 1 })
      );
    });

    it('seeds the stored compaction summary and the last call usage into a resumed turn', async () => {
      const { context, streamEvents } = setup();
      const conversation = createEmptyConversation({
        rounds: [
          createRound({
            id: 'round-1',
            status: ConversationRoundStatus.awaitingPrompt,
            steps: [pausedCall],
            pending_prompts: [
              { id: 'p1', type: AgentPromptType.confirmation, title: 't', message: 'm' },
            ],
            state: {
              version: 2,
              agent: {
                current_cycle: 1,
                error_count: 0,
                nodes: [
                  {
                    step: 'execute_tool',
                    tool_call_id: 'call-1',
                    tool_id: 'my.tool',
                    tool_params: { q: 1 },
                    tool_state: undefined,
                  },
                ],
              },
            },
          }),
        ],
        state: { compaction_summary: storedSummary },
      });
      getPendingTurnMock.mockImplementation(realGetPendingTurn);
      (context.promptManager.dump as jest.Mock).mockReturnValue({ responses: {} });
      prepareConversationMock.mockResolvedValue({
        timeline: timelineFromRounds([
          {
            id: 'round-0',
            input: { message: 'earlier' },
            model_usage: {
              connector_id: 'connector-1',
              llm_calls: 1,
              input_tokens: 100,
              output_tokens: 1,
              last_call_input_tokens: 42,
            },
          },
        ]),
        nextInput: { message: 'hello', attachments: [] },
        attachments: [],
        attachmentTypes: [],
        attachmentStateManager: context.attachmentStateManager,
      } as any);

      await runDefaultAgentMode(
        {
          nextInput: { prompts: { p1: { allow: true } } },
          agentConfiguration: { tools: [] } as any,
          conversation,
        },
        context
      );

      const command = initialCommand(streamEvents);
      expect(command.update).toMatchObject({
        steps: new Overwrite([pausedCall]),
        compactionSummary: storedSummary,
        lastCallUsage: { inputTokens: 42 },
      });
      const tracker = createAgentGraphMock.mock.calls[0][0].toolExecutionBuffer as RunTracker;
      expect(tracker.latestState().compactionSummary).toEqual(storedSummary);
      expect(tracker.executionProjection()).toEqual([
        expect.objectContaining({ tool_call_id: 'call-1' }),
      ]);
    });

    it('resumes through the background check when the turn only paused on an ask_user_question', async () => {
      const { context, streamEvents } = setup();
      const question = { question: 'Pick', options: [{ label: 'a' }], multi_select: false };
      const conversation = createEmptyConversation({
        rounds: [
          createRound({
            id: 'round-1',
            status: ConversationRoundStatus.awaitingPrompt,
            steps: [createAskUserQuestionStep({ prompt_id: 'q1', questions: [question] })],
            pending_prompts: [
              { id: 'q1', type: AgentPromptType.ask_user_question, questions: [question] },
            ],
          }),
        ],
      });
      getPendingTurnMock.mockImplementation(realGetPendingTurn);
      (context.promptManager.dump as jest.Mock).mockReturnValue({
        responses: {
          q1: { type: AgentPromptType.ask_user_question, response: { answers: [{ choice: [0] }] } },
        },
      });

      await runDefaultAgentMode(
        {
          nextInput: {
            prompts: { q1: { answers: [{ choice: [0] }] } },
          },
          agentConfiguration: { tools: [] } as any,
          conversation,
        },
        context
      );

      const command = initialCommand(streamEvents);
      expect(command.goto).toEqual([nodeNames.checkBackgroundWork]);
      expect(command.update).toMatchObject({ pendingToolCallIds: [], researchOutcome: undefined });
      // the consumed answer is removed from the prompt manager and replayed as an event
      expect(context.promptManager.delete).toHaveBeenCalledWith('q1');
      const emitted = (context.events.emit as jest.Mock).mock.calls.map(([event]) => event);
      expect(emitted).toContainEqual(
        expect.objectContaining({
          type: ChatEventType.userQuestionAnswered,
          data: { prompt_id: 'q1', answers: [{ choice: [0] }] },
        })
      );
    });
  });
});

describe('getRecursionLimit', () => {
  it('covers a run that spends its whole cycle budget and then answers, with room to spare', () => {
    // start, init, five nodes per tool-calling cycle, then the answering cycle and finalize (pinned in graph.test)
    const fullBudget = (cycleLimit: number) => 5 * cycleLimit + 7;

    for (const cycleLimit of [1, 10, 30]) {
      expect(getRecursionLimit(cycleLimit)).toBeGreaterThan(fullBudget(cycleLimit));
    }
    expect(getRecursionLimit(30)).toBe(185);
  });
});

describe('runDefaultAgentMode attachment bound tools', () => {
  const AttachmentDynamicToolsMock = AttachmentDynamicTools as jest.MockedClass<
    typeof AttachmentDynamicTools
  >;
  const definition: DynamicToolDefinition = {
    tool_id: 'bound.tool',
    description: 'Fetch the host',
    parameters: { type: 'object', properties: {} },
  };
  const { prepare, get, sync } = mockAttachmentDynamicTools;

  beforeEach(() => {
    jest.clearAllMocks();
    createPreExecutionStepsMock.mockReturnValue([]);
    get.mockReturnValue([definition]);
  });

  const run = async ({ timeline = [] }: { timeline?: unknown[] } = {}) => {
    const context = createAgentHandlerContextMock();
    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector' },
      chatModel: {} as any,
    } as any);
    context.toolManager.getToolIdMapping.mockReturnValue(new Map());
    (context.attachmentStateManager.drainChanges as jest.Mock).mockReturnValueOnce([
      { kind: 'added', attachment_id: 'a1', attachment_type: 'text', current_version: 1 },
    ]);
    getPendingTurnMock.mockReturnValue(undefined);
    selectToolsMock.mockResolvedValue({ staticTools: [] });
    prepareConversationMock.mockResolvedValue({
      timeline,
      nextInput: { message: 'hello', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);
    extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
    createAgentGraphMock.mockReturnValue({ streamEvents: jest.fn(() => []) } as any);

    await runDefaultAgentMode(
      { nextInput: { message: 'hello' }, agentConfiguration: { tools: [] } as any },
      context
    );
    return {
      context,
      graphParams: createAgentGraphMock.mock.calls[0][0],
      ...createPromptFactoryMock.mock.calls[0][0],
    };
  };

  it('resolves the definitions of the timeline and incoming attachment events', async () => {
    const timelineEvent = attachmentEventFixture({ id: 'att' });
    const noteEvent = { id: 'note', type: 'note' };

    const { context, processedConversation } = await run({
      timeline: [noteEvent, timelineEvent],
    });

    expect(AttachmentDynamicToolsMock).toHaveBeenCalledWith({
      attachmentStateManager: context.attachmentStateManager,
      attachmentsService: context.attachments,
      formatContext: { request: context.request, spaceId: context.spaceId },
      toolProvider: context.toolProvider,
      isNativeTool: expect.any(Function),
      logger: context.logger,
    });
    // only attachment events: the timeline's, then the incoming message's
    expect(prepare).toHaveBeenCalledWith([
      timelineEvent,
      expect.objectContaining({ data: expect.objectContaining({ source: 'chat_input' }) }),
    ]);
    expect(processedConversation.boundToolDefinitions?.(timelineEvent)).toEqual([definition]);
    expect(get).toHaveBeenCalledWith(timelineEvent);
  });

  it('resolves the definitions before the prompt is built', async () => {
    await run();

    expect(prepare.mock.invocationCallOrder[0]).toBeLessThan(
      createPromptFactoryMock.mock.invocationCallOrder[0]
    );
  });

  it('resolves the definitions of the attachments no event announces when asked', async () => {
    const timelineEvent = attachmentEventFixture({ id: 'att' });
    const legacyDefinition: DynamicToolDefinition = { ...definition, tool_id: 'legacy.bound' };
    mockAttachmentDynamicTools.unannouncedDefinitions.mockResolvedValueOnce([legacyDefinition]);

    const { processedConversation } = await run({ timeline: [timelineEvent] });

    // resolved when the prompt is built, against the rendered events
    expect(await processedConversation.unannouncedBoundToolDefinitions?.()).toEqual([
      legacyDefinition,
    ]);
    expect(mockAttachmentDynamicTools.unannouncedDefinitions).toHaveBeenCalledWith([
      timelineEvent,
      expect.objectContaining({ data: expect.objectContaining({ source: 'chat_input' }) }),
    ]);
  });

  it('keeps the notice of the attachments no event announces stable within the run', async () => {
    const legacyDefinition: DynamicToolDefinition = { ...definition, tool_id: 'legacy.bound' };
    // the run's tools then update the legacy attachment: its new version is announced
    mockAttachmentDynamicTools.unannouncedDefinitions
      .mockResolvedValueOnce([legacyDefinition])
      .mockResolvedValueOnce([]);

    const { processedConversation } = await run();
    const first = await processedConversation.unannouncedBoundToolDefinitions?.();
    const second = await processedConversation.unannouncedBoundToolDefinitions?.();

    // resolved once: the notice ahead of the history is part of the cached prompt prefix, so the
    // update's event carries the new definitions rather than the notice losing the old ones
    expect(first).toEqual([legacyDefinition]);
    expect(second).toEqual([legacyDefinition]);
    expect(mockAttachmentDynamicTools.unannouncedDefinitions).toHaveBeenCalledTimes(1);
  });

  it('keeps the notice of a summary snapshot stable within the run', async () => {
    const gone: DynamicToolDefinition = { ...definition, tool_id: 'gone.tool' };
    const summary = (createdAt: string) =>
      ({ created_at: createdAt, dynamic_tools: [definition, gone] }) as CompactionSummary;
    const stored = summary('2026-01-01T00:00:00.000Z');

    const { context, processedConversation } = await run();
    const { hasDynamicTool } = context.toolManager;
    // an attachment deleted before the run: its tool is not registered
    hasDynamicTool.mockImplementation((toolId: string) => toolId !== gone.tool_id);
    const first = processedConversation.summaryDynamicToolDefinitions?.(stored);
    // the run's tools then delete the attachment the other tool belongs to
    hasDynamicTool.mockReturnValue(false);
    const second = processedConversation.summaryDynamicToolDefinitions?.(stored);

    // decided once: the notice ahead of the history is part of the cached prompt prefix, so the
    // deletion's event tells the model rather than the notice losing the definition
    expect(first).toEqual([definition]);
    expect(second).toEqual([definition]);
    // a summary generated during the run is decided when it is first rendered
    expect(
      processedConversation.summaryDynamicToolDefinitions?.(summary('2026-01-02T00:00:00.000Z'))
    ).toEqual([]);
  });

  it('counts an event the summary hides as not announcing its tools', async () => {
    const hiddenEvent = attachmentEventFixture({ id: 'hidden' });
    const visibleEvent = attachmentEventFixture({ id: 'visible', attachmentId: 'att-2' });
    jest.mocked(visibleNoticeEvents).mockReturnValueOnce([visibleEvent]);

    const { processedConversation } = await run({ timeline: [hiddenEvent, visibleEvent] });
    await processedConversation.unannouncedBoundToolDefinitions?.();

    // the events `prepare` resolved: the tools of a hidden event get the notice ahead of the history
    const [prepared] = prepare.mock.calls[0];
    expect(prepared).toEqual([
      visibleEvent,
      expect.objectContaining({ data: expect.objectContaining({ source: 'chat_input' }) }),
    ]);
    expect(mockAttachmentDynamicTools.unannouncedDefinitions).toHaveBeenCalledWith(prepared);
  });

  it('syncs the bound tools into the registry after the restored dynamic tools', async () => {
    const { context } = await run();

    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(context.toolManager);
    expect(sync.mock.invocationCallOrder[0]).toBeGreaterThan(
      context.toolManager.addTools.mock.invocationCallOrder.at(-1)!
    );
  });

  it('tells the attachment tools which tool ids the tool manager binds natively', async () => {
    const { context } = await run();
    const [{ isNativeTool }] = AttachmentDynamicToolsMock.mock.calls[0];
    context.toolManager.hasExecutableTool.mockImplementation(
      (toolId: string) => toolId === 'native.tool'
    );

    expect(isNativeTool('native.tool')).toBe(true);
    expect(isNativeTool('other.tool')).toBe(false);
  });

  describe('when a tool batch produces attachment events', () => {
    /** Ends a tool batch that added an attachment, as the graph does; returns the drained events. */
    const drainToolBatch = async ({ context, graphParams }: Awaited<ReturnType<typeof run>>) => {
      (context.attachmentStateManager.drainChanges as jest.Mock).mockReturnValueOnce([
        {
          kind: 'added',
          attachment_id: 'a2',
          attachment_type: 'text',
          current_version: 1,
          tool_call_id: 'c1',
        },
      ]);
      return graphParams.runNoticeEvents?.drainToolCalls(['c1']);
    };

    it('resolves the definitions of the drained events, then syncs the bound tools', async () => {
      const result = await run();

      const drained = await drainToolBatch(result);

      expect(drained).toEqual([
        expect.objectContaining({ data: expect.objectContaining({ attachment_id: 'a2' }) }),
      ]);
      expect(prepare).toHaveBeenLastCalledWith(drained);
      expect(sync).toHaveBeenCalledTimes(2);
      expect(sync).toHaveBeenLastCalledWith(result.context.toolManager);
      expect(prepare.mock.invocationCallOrder.at(-1)).toBeLessThan(
        sync.mock.invocationCallOrder.at(-1)!
      );
    });
  });

  it('selects the tools while the definitions resolve, and syncs once they are', async () => {
    const order: string[] = [];
    let selectToolsCalled = () => {};
    const selectToolsStarted = new Promise<void>((resolve) => {
      selectToolsCalled = resolve;
    });
    let prepareCalled = () => {};
    const prepareStarted = new Promise<void>((resolve) => {
      prepareCalled = resolve;
    });
    // Each waits for the other to be called: run one after the other, neither would resolve.
    prepare.mockImplementationOnce(async () => {
      prepareCalled();
      await selectToolsStarted;
      order.push('prepared');
    });
    selectToolsMock.mockImplementationOnce(async () => {
      selectToolsCalled();
      await prepareStarted;
      order.push('selected');
      return { staticTools: [] };
    });
    sync.mockImplementationOnce(async () => {
      order.push('sync');
    });

    await run();

    expect(order.toSorted()).toEqual(['prepared', 'selected', 'sync']);
    expect(order.at(-1)).toBe('sync');
  });
});

describe('runDefaultAgentMode skill dynamic tools', () => {
  const SkillDynamicToolsMock = SkillDynamicTools as jest.MockedClass<typeof SkillDynamicTools>;
  const definition: DynamicToolDefinition = {
    tool_id: 'skill.tool',
    description: 'Fetch the alerts',
    parameters: { type: 'object', properties: {} },
  };
  const { prepare, get, restore, loadedSkillIds, sync } = mockSkillDynamicTools;

  beforeEach(() => {
    jest.clearAllMocks();
    createPreExecutionStepsMock.mockReturnValue([]);
    get.mockReturnValue([definition]);
  });

  const run = async ({
    timeline = [],
    compactionSummary,
  }: { timeline?: unknown[]; compactionSummary?: CompactionSummary } = {}) => {
    const context = createAgentHandlerContextMock();
    jest.spyOn(context.modelProvider, 'getDefaultModel').mockResolvedValue({
      connector: { name: 'test-connector' },
      chatModel: {} as any,
    } as any);
    context.toolManager.getToolIdMapping.mockReturnValue(new Map());
    getPendingTurnMock.mockReturnValue(undefined);
    selectToolsMock.mockResolvedValue({ staticTools: [] });
    prepareConversationMock.mockResolvedValue({
      timeline,
      nextInput: { message: 'hello', attachments: [] },
      attachments: [],
      attachmentTypes: [],
      attachmentStateManager: context.attachmentStateManager,
    } as any);
    extractRoundMock.mockResolvedValue(createRound({ id: 'round-1' }));
    // the state is built from the last one the graph streamed
    createAgentGraphMock.mockReturnValue({
      streamEvents: jest.fn(() => [
        createRootStateChunkEvent('default-agent-builder-agent', { steps: [] }),
      ]),
    } as any);

    await runDefaultAgentMode(
      {
        nextInput: { message: 'hello' },
        agentConfiguration: { tools: [] } as any,
        ...(compactionSummary
          ? {
              conversation: createEmptyConversation({
                state: { compaction_summary: compactionSummary },
              }),
            }
          : {}),
      },
      context
    );
    const [{ getConversationState }] = addRoundCompleteEventMock.mock.calls[0];
    return {
      context,
      getConversationState,
      graphParams: createAgentGraphMock.mock.calls[0][0],
      ...createPromptFactoryMock.mock.calls[0][0],
    };
  };

  it('resolves the definitions of the timeline skill loads, apart from the attachment events', async () => {
    const skillEvent = skillLoadedEventFixture({ id: 'skill', toolCallId: 'call-1' });
    const attachmentEvent = attachmentEventFixture({ id: 'att' });

    const { context, processedConversation } = await run({
      timeline: [attachmentEvent, skillEvent],
    });

    expect(SkillDynamicToolsMock).toHaveBeenCalledWith({
      skillsService: context.skills,
      skillsStore: context.skillsStore,
      toolProvider: context.toolProvider,
      isNativeTool: expect.any(Function),
      request: context.request,
      logger: context.logger,
    });
    expect(prepare).toHaveBeenCalledWith([skillEvent]);
    expect(mockAttachmentDynamicTools.prepare).toHaveBeenCalledWith([attachmentEvent]);
    expect(processedConversation.boundToolDefinitions?.(skillEvent)).toEqual([definition]);
    expect(get).toHaveBeenCalledWith(skillEvent);
    expect(mockAttachmentDynamicTools.get).not.toHaveBeenCalled();
  });

  it('restores the skills the summary lists before those of the visible events', async () => {
    const skillEvent = skillLoadedEventFixture({ id: 'skill', toolCallId: 'call-1' });

    await run({
      timeline: [skillEvent],
      compactionSummary: {
        summarized_up_to: { round_id: 'round-0', tool_call_id: 'call-0' },
        created_at: '2026-01-01T00:00:00.000Z',
        loaded_skill_ids: ['summarized-skill'],
      } as Partial<CompactionSummary> as CompactionSummary,
    });

    expect(restore).toHaveBeenCalledWith(['summarized-skill']);
    expect(restore.mock.invocationCallOrder[0]).toBeLessThan(prepare.mock.invocationCallOrder[0]);
    expect(prepare.mock.invocationCallOrder[0]).toBeLessThan(sync.mock.invocationCallOrder[0]);
  });

  it('restores nothing when no summary lists a skill', async () => {
    await run();

    expect(restore).not.toHaveBeenCalled();
  });

  it('syncs the skill tools into the registry before the attachment tools', async () => {
    const { context } = await run();

    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(context.toolManager);
    expect(sync.mock.invocationCallOrder[0]).toBeGreaterThan(
      context.toolManager.addTools.mock.invocationCallOrder.at(-1)!
    );
    expect(sync.mock.invocationCallOrder[0]).toBeLessThan(
      mockAttachmentDynamicTools.sync.mock.invocationCallOrder[0]
    );
  });

  it('resolves and syncs the tools of a skill a tool batch loaded', async () => {
    const { context, graphParams } = await run();
    context.skillLoads.drain.mockReturnValueOnce([{ skill_id: 'skill-1', tool_call_id: 'c1' }]);

    const drained = await graphParams.runNoticeEvents?.drainToolCalls(['c1']);

    expect(drained).toEqual([
      expect.objectContaining({
        type: 'skill_loaded',
        data: { skill_id: 'skill-1', tool_call_id: 'c1' },
      }),
    ]);
    expect(prepare).toHaveBeenLastCalledWith(drained);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(prepare.mock.invocationCallOrder.at(-1)).toBeLessThan(
      sync.mock.invocationCallOrder.at(-1)!
    );
    // no attachment changed, and their tools are synced again, after the skills': an attachment's
    // tool keeps winning an id both provide
    expect(mockAttachmentDynamicTools.sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.invocationCallOrder.at(-1)).toBeLessThan(
      mockAttachmentDynamicTools.sync.mock.invocationCallOrder.at(-1)!
    );
  });

  it('gives the compaction the loaded skills to list in its summary', async () => {
    loadedSkillIds.mockReturnValue(['skill-1']);

    const { graphParams } = await run();

    expect(graphParams.contextManagement?.loadedSkillIds?.()).toEqual(['skill-1']);
  });

  it('does not persist the dynamic tool ids: the events and the summary carry the loaded skills', async () => {
    const { getConversationState } = await run();

    expect(getConversationState()).not.toHaveProperty('dynamic_tool_ids');
  });
});
