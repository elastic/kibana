/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject, ReplaySubject } from 'rxjs';
import {
  ChatTriggerMode,
  ChatEventType,
  SELF_AGENT_ID,
  SubagentMode,
  internalTools,
} from '@kbn/agent-builder-common';
import type {
  AgentApprovals,
  AutoApprovedApi,
  ChatEvent,
  ConversationRound,
  InteractivityConfig,
} from '@kbn/agent-builder-common';
import { EffortLevels } from '@kbn/agent-builder-common/model_provider';
import { AgentPromptType, ConfirmationStatus } from '@kbn/agent-builder-common/agents/prompts';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { isToolHandlerInterruptReturn } from '@kbn/agent-builder-server/tools';
import { agentBuilderMocks } from '../../../../mocks';
import type { ModelProviderMock } from '../../../../test_utils';
import type { ToolPromptManagerMock } from '../../../../test_utils/runner';
import { createToolPromptManagerMock } from '../../../../test_utils/runner';
import { createSubagentTool } from './run_subagent';
import { SubagentTracker } from '../subagent_tracker';

const createMockContext = (
  selectedConnectorId = 'selected-connector',
  interactivity: InteractivityConfig = { enabled: true }
) => {
  const modelProvider: ModelProviderMock = agentBuilderMocks.createModelProvider();
  modelProvider.selectModel.mockResolvedValue({
    connector: { connectorId: selectedConnectorId },
    chatModel: {},
    inferenceClient: {},
  } as never);

  const prompts: ToolPromptManagerMock = createToolPromptManagerMock();
  prompts.checkConfirmationStatus.mockReturnValue({ status: ConfirmationStatus.unprompted });
  prompts.askForConfirmation.mockImplementation((confirm) => ({
    prompt: { type: AgentPromptType.confirmation, ...confirm },
  }));

  return {
    context: {
      events: { reportProgress: jest.fn(), sendUiEvent: jest.fn() },
      modelProvider,
      prompts,
      interactivity,
      callContext: {
        toolId: 'run_subagent',
        toolCallId: 'tool-call-id',
        callSource: 'agent',
      },
    } as any,
    modelProvider,
    prompts,
  };
};

const callHandler = async (
  tool: ReturnType<typeof createSubagentTool>,
  params: {
    agent_id?: string;
    description: string;
    prompt: string;
    run_in_background?: boolean;
    trigger_mode?: ChatTriggerMode;
    effort?: EffortLevels;
    mode?: SubagentMode;
    name?: string;
    auto_approved_apis?: { elasticsearch?: string[]; kibana?: string[] };
  },
  context: ReturnType<typeof createMockContext>['context']
) => tool.handler({ agent_id: 'test-agent', ...params }, context) as Promise<{ results: any[] }>;

describe('createSubagentTool', () => {
  const mockRound = {
    id: 'round-1',
    status: 'completed',
    input: { message: 'test' },
    steps: [],
    response: { message: 'Sub-agent response text' },
    started_at: new Date().toISOString(),
    time_to_first_token: 100,
    time_to_last_token: 500,
    model_usage: { input_tokens: 10, output_tokens: 20 },
  } as unknown as ConversationRound;

  it('returns the sub-agent final response on success', async () => {
    // Use ReplaySubject so events are replayed to late subscribers (after await resolves)
    const events$ = new ReplaySubject<ChatEvent>();
    events$.next({
      type: ChatEventType.roundComplete,
      data: { round: mockRound },
    } as ChatEvent);
    events$.complete();

    const tool = createSubagentTool({
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      subAgentExecutor: {
        executeSubAgent: jest.fn().mockResolvedValue({
          executionId: 'sub-exec-id',
          events$: events$.asObservable(),
        }),
        getExecution: jest.fn(),
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
      },
      abortSignal: new AbortController().signal,
    });

    const { context } = createMockContext();
    const result = await callHandler(
      tool,
      { description: 'test task', prompt: 'Do something' },
      context
    );
    expect(result.results).toHaveLength(1);
    expect(result.results![0].type).toBe(ToolResultType.other);
    expect(result.results![0].data).toEqual({
      agent_execution_id: 'sub-exec-id',
      response: { message: 'Sub-agent response text' },
      mode: 'foreground',
      status: 'completed',
    });
  });

  it('returns error result when sub-agent execution fails', async () => {
    const tool = createSubagentTool({
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      subAgentExecutor: {
        executeSubAgent: jest.fn().mockRejectedValue(new Error('LLM timeout')),
        getExecution: jest.fn(),
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
      },
      abortSignal: new AbortController().signal,
    });

    const { context } = createMockContext();
    const result = await callHandler(
      tool,
      { description: 'test', prompt: 'Do something' },
      context
    );
    expect(result.results).toHaveLength(1);
    expect(result.results![0].type).toBe(ToolResultType.error);
    expect(result.results![0].data).toEqual(
      expect.objectContaining({ message: expect.stringContaining('LLM timeout') })
    );
  });

  it('returns error result when no round complete event is emitted', async () => {
    const events$ = new Subject<ChatEvent>();

    const tool = createSubagentTool({
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      subAgentExecutor: {
        executeSubAgent: jest.fn().mockResolvedValue({
          executionId: 'sub-exec-id',
          events$: events$.asObservable(),
        }),
        getExecution: jest.fn(),
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
      },
    });

    const { context } = createMockContext();
    const resultPromise = callHandler(
      tool,
      { description: 'test', prompt: 'Do something' },
      context
    );

    // Complete without emitting roundComplete
    events$.complete();

    const result = await resultPromise;
    expect(result.results).toHaveLength(1);
    expect(result.results![0].type).toBe(ToolResultType.error);
    expect(result.results![0].data).toEqual(
      expect.objectContaining({
        message: expect.stringContaining('without a round complete event'),
      })
    );
  });

  it('passes correct params to executeSubAgent', async () => {
    const events$ = new ReplaySubject<ChatEvent>();
    events$.next({
      type: ChatEventType.roundComplete,
      data: { round: mockRound },
    } as ChatEvent);
    events$.complete();

    const executeSubAgent = jest.fn().mockResolvedValue({
      executionId: 'sub-exec-id',
      events$: events$.asObservable(),
    });

    const abortSignal = new AbortController().signal;
    const tool = createSubagentTool({
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      subAgentExecutor: {
        executeSubAgent,
        getExecution: jest.fn(),
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
      },
      abortSignal,
    });

    const { context, modelProvider } = createMockContext('selected-connector');
    await callHandler(
      tool,
      {
        description: 'Summarize data',
        prompt: 'Summarize the following data...',
        effort: EffortLevels.high,
      },
      context
    );

    expect(modelProvider.selectModel).toHaveBeenCalledWith({ effortLevel: 'high' });
    expect(executeSubAgent).toHaveBeenCalledWith({
      agentId: 'test-agent',
      modelSource: { connectorId: 'selected-connector' },
      parentExecutionId: 'parent-exec-id',
      prompt: 'Summarize data\n\nSummarize the following data...',
      abortSignal,
    });
  });

  describe('when the parent runs on an inference feature', () => {
    const completedEvents$ = () => {
      const events$ = new ReplaySubject<ChatEvent>();
      events$.next({ type: ChatEventType.roundComplete, data: { round: mockRound } } as ChatEvent);
      events$.complete();
      return events$.asObservable();
    };

    it("forwards the parent's featureId to the sub-agent executor as inferenceFeatureId", async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec-id',
        parentModel: { featureId: 'parent_feature' },
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });

      const { context, modelProvider } = createMockContext();
      await callHandler(
        tool,
        { description: 'test', prompt: 'Do something', effort: EffortLevels.high },
        context
      );

      expect(modelProvider.selectModel).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ modelSource: { featureId: 'parent_feature' } })
      );
    });

    it("forwards the parent's featureId when creating a persistent sub-agent", async () => {
      const createSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'child-exec', events$: completedEvents$() });
      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec-id',
        parentModel: { featureId: 'parent_feature' },
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          getExecution: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker: new SubagentTracker(),
        conversationExists: jest.fn().mockResolvedValue(false),
      });

      const { context, modelProvider } = createMockContext();
      await callHandler(
        tool,
        {
          description: 'test',
          prompt: 'Do something',
          mode: SubagentMode.persistent,
          name: 'solver',
        },
        context
      );

      expect(modelProvider.selectModel).not.toHaveBeenCalled();
      expect(createSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ modelSource: { featureId: 'parent_feature' } })
      );
    });

    it('runs a low-effort sub-agent on the fast connector instead of the parent feature', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec-id',
        parentModel: { featureId: 'parent_feature' },
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });

      const { context, modelProvider } = createMockContext('fast-connector');
      modelProvider.hasFastModel.mockResolvedValue(true);
      await callHandler(
        tool,
        { description: 'test', prompt: 'Do something', effort: EffortLevels.low },
        context
      );

      expect(modelProvider.selectModel).toHaveBeenCalledWith({ effortLevel: 'low' });
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ modelSource: { connectorId: 'fast-connector' } })
      );
    });
  });

  it('defaults effort to medium when not provided', async () => {
    const events$ = new ReplaySubject<ChatEvent>();
    events$.next({
      type: ChatEventType.roundComplete,
      data: { round: mockRound },
    } as ChatEvent);
    events$.complete();

    const tool = createSubagentTool({
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      subAgentExecutor: {
        executeSubAgent: jest.fn().mockResolvedValue({
          executionId: 'sub-exec-id',
          events$: events$.asObservable(),
        }),
        getExecution: jest.fn(),
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
      },
      abortSignal: new AbortController().signal,
    });

    const { context, modelProvider } = createMockContext();
    await callHandler(tool, { description: 'test', prompt: 'Do something' }, context);

    expect(modelProvider.selectModel).toHaveBeenCalledWith({ effortLevel: 'medium' });
  });

  describe('when the sub-agent declares its own inference feature', () => {
    const allowedSubagents = [
      { id: 'solution-agent', description: 'Solution.', inferenceFeatureId: 'my_feature' },
    ];

    const completedEvents$ = () => {
      const events$ = new ReplaySubject<ChatEvent>();
      events$.next({ type: ChatEventType.roundComplete, data: { round: mockRound } } as ChatEvent);
      events$.complete();
      return events$.asObservable();
    };

    it('runs a one-shot sub-agent without passing the parent model', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createSubagentTool({
        ownerAgentId: 'owner-agent',
        allowedSubagents,
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });

      const { context, modelProvider } = createMockContext();
      await callHandler(
        tool,
        {
          agent_id: 'solution-agent',
          description: 'test',
          prompt: 'Do something',
          effort: EffortLevels.low,
        },
        context
      );

      expect(modelProvider.selectModel).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'solution-agent', modelSource: undefined })
      );
    });

    it('creates a persistent sub-agent without passing the parent model', async () => {
      const createSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'child-exec', events$: completedEvents$() });
      const tool = createSubagentTool({
        ownerAgentId: 'owner-agent',
        allowedSubagents,
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          getExecution: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker: new SubagentTracker(),
        conversationExists: jest.fn().mockResolvedValue(false),
      });

      const { context, modelProvider } = createMockContext();
      await callHandler(
        tool,
        {
          agent_id: 'solution-agent',
          description: 'test',
          prompt: 'Do something',
          mode: SubagentMode.persistent,
          name: 'solver',
        },
        context
      );

      expect(modelProvider.selectModel).not.toHaveBeenCalled();
      expect(createSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'solution-agent', modelSource: undefined })
      );
    });
  });

  it('offers no trigger_mode, and promises no wake, while a finished sub-agent cannot wake the parent', async () => {
    const events$ = new ReplaySubject<ChatEvent>();
    const executeSubAgent = jest.fn().mockResolvedValue({
      executionId: 'bg-exec-id',
      events$: events$.asObservable(),
    });
    const tool = createSubagentTool({
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      subAgentExecutor: {
        executeSubAgent,
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
        getExecution: jest.fn(),
      },
      backgroundExecutionService: {
        registerExecution: jest.fn(),
        getState: jest.fn(),
        hasPending: jest.fn(),
        checkForCompletions: jest.fn(),
      } as any,
    });

    expect(tool.schema.shape).not.toHaveProperty('trigger_mode');

    const { context } = createMockContext();
    const result = await callHandler(
      tool,
      { description: 'background task', prompt: 'Do it', run_in_background: true },
      context
    );

    expect(result.results[0].data).toEqual({
      agent_execution_id: 'bg-exec-id',
      mode: 'background',
      status: 'queued',
    });
    expect(executeSubAgent).toHaveBeenCalledWith(expect.objectContaining({ background: {} }));

    events$.complete();
  });

  it('returns execution_id immediately when run_in_background is true', async () => {
    const events$ = new ReplaySubject<ChatEvent>();
    const registerExecution = jest.fn();
    const executeSubAgent = jest.fn().mockResolvedValue({
      executionId: 'bg-exec-id',
      events$: events$.asObservable(),
    });

    const tool = createSubagentTool({
      backgroundWakeEnabled: true,
      ownerAgentId: 'test-agent',
      allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
      executionId: 'parent-exec-id',
      parentConversationId: 'parent-convo',
      subAgentExecutor: {
        executeSubAgent,
        getExecution: jest.fn(),
        createSubAgent: jest.fn(),
        sendToSubAgent: jest.fn(),
      },
      backgroundExecutionService: {
        registerExecution,
        getState: jest.fn(),
        hasPending: jest.fn(),
        checkForCompletions: jest.fn(),
      } as any,
    });

    const { context } = createMockContext();
    const result = await callHandler(
      tool,
      {
        description: 'background task',
        prompt: 'Do something in background',
        run_in_background: true,
      },
      context
    );

    expect(result.results).toHaveLength(1);
    expect(result.results[0].data).toEqual({
      agent_execution_id: 'bg-exec-id',
      mode: 'background',
      status: 'queued',
      trigger_mode: 'always',
    });
    expect(registerExecution).toHaveBeenCalledWith('bg-exec-id', 'test-agent');
    expect(executeSubAgent).toHaveBeenCalledWith(
      expect.objectContaining({ background: { parentTriggerMode: 'always' } })
    );
    expect(executeSubAgent.mock.calls[0][0]).not.toHaveProperty('abortSignal');

    const queued = await callHandler(
      tool,
      {
        description: 'later',
        prompt: 'Leave it for later',
        run_in_background: true,
        trigger_mode: ChatTriggerMode.Never,
      },
      context
    );
    expect(queued.results[0].data).toEqual(expect.objectContaining({ trigger_mode: 'never' }));
    expect(executeSubAgent).toHaveBeenLastCalledWith(
      expect.objectContaining({ background: { parentTriggerMode: 'never' } })
    );

    // Clean up — complete the observable (it's still running in the background)
    events$.complete();
  });

  describe('persistent mode', () => {
    const persistentMockRound = {
      id: 'round-p',
      status: 'completed',
      input: { message: 'hello' },
      steps: [],
      response: { message: 'Hi from researcher' },
      started_at: new Date().toISOString(),
      time_to_first_token: 100,
      time_to_last_token: 500,
      model_usage: { input_tokens: 5, output_tokens: 10 },
    } as unknown as ConversationRound;

    const roundCompleteEvents$ = () => {
      const events$ = new ReplaySubject<ChatEvent>();
      events$.next({
        type: ChatEventType.roundComplete,
        data: { round: persistentMockRound },
      } as ChatEvent);
      events$.complete();
      return events$;
    };

    it('creates a new persistent sub-agent (foreground) and registers on tracker', async () => {
      const events$ = roundCompleteEvents$();
      const createSubAgent = jest.fn().mockResolvedValue({
        executionId: 'child-exec',
        events$: events$.asObservable(),
      });
      const subagentTracker = new SubagentTracker();
      const conversationExists = jest.fn().mockResolvedValue(false);

      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker,
        conversationExists,
      });

      const { context } = createMockContext('conn-x');
      const result = await callHandler(
        tool,
        {
          description: 'find flaky tests',
          prompt: 'Look into CI',
          mode: SubagentMode.persistent,
          name: 'researcher',
        },
        context
      );

      expect(result.results).toHaveLength(1);
      expect(result.results[0].type).toBe(ToolResultType.other);
      expect(result.results[0].data).toEqual({
        agent_execution_id: 'child-exec',
        mode: 'foreground',
        status: 'completed',
        response: { message: 'Hi from researcher' },
      });

      expect(createSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: 'test-agent',
          parentConversationId: 'parent-convo',
          parentExecutionId: 'parent-exec',
          subagentName: 'researcher',
          subagentPurpose: 'find flaky tests',
          modelSource: { connectorId: 'conn-x' },
        })
      );
      // Fresh tracker → conversationExists probe not invoked (nothing to check).
      expect(conversationExists).not.toHaveBeenCalled();
      // Roster updated with the freshly created child.
      const child = createSubAgent.mock.calls[0][0].conversationId as string;
      expect(subagentTracker.get('researcher')).toEqual({
        conversation_id: child,
        agent_id: 'test-agent',
      });
    });

    describe('when the sub-agent requires persistent mode', () => {
      const persistentOnly = [
        {
          id: 'test-agent',
          description: 'Needs a conversation.',
          requiredMode: SubagentMode.persistent,
        },
      ];

      it('creates a persistent sub-agent with a generated name when called transiently', async () => {
        const createSubAgent = jest.fn().mockResolvedValue({
          executionId: 'child-exec',
          events$: roundCompleteEvents$().asObservable(),
        });
        const executeSubAgent = jest.fn();
        const subagentTracker = new SubagentTracker();

        const tool = createSubagentTool({
          ownerAgentId: 'owner-agent',
          allowedSubagents: persistentOnly,
          executionId: 'parent-exec',
          subAgentExecutor: {
            executeSubAgent,
            createSubAgent,
            sendToSubAgent: jest.fn(),
            getExecution: jest.fn(),
          },
          parentConversationId: 'parent-convo',
          subagentTracker,
          conversationExists: jest.fn().mockResolvedValue(false),
        });

        expect(tool.description).toContain(
          '- test-agent (always runs as a persistent sub-agent; `mode` is ignored): Needs a conversation.'
        );

        const { context } = createMockContext();
        const result = await callHandler(
          tool,
          { description: 'count logs', prompt: 'How many logs?' },
          context
        );

        expect(result.results[0].type).toBe(ToolResultType.other);
        expect(executeSubAgent).not.toHaveBeenCalled();
        const { subagentName } = createSubAgent.mock.calls[0][0];
        expect(subagentName).toMatch(/^test-agent-[0-9a-f]{8}$/);
        expect(subagentTracker.get(subagentName)).toEqual(
          expect.objectContaining({ agent_id: 'test-agent' })
        );
      });

      it('refuses the sub-agent in an execution that persists nothing', async () => {
        const createSubAgent = jest.fn();
        const executeSubAgent = jest.fn();

        const tool = createSubagentTool({
          ownerAgentId: 'owner-agent',
          allowedSubagents: persistentOnly,
          executionId: 'parent-exec',
          subAgentExecutor: {
            executeSubAgent,
            createSubAgent,
            sendToSubAgent: jest.fn(),
            getExecution: jest.fn(),
          },
          transientOnly: true,
        });

        const { context } = createMockContext();
        const result = await callHandler(
          tool,
          { description: 'count logs', prompt: 'How many logs?' },
          context
        );

        expect(result.results[0].type).toBe(ToolResultType.error);
        expect(result.results[0].data.message).toContain(
          'Agent "test-agent" only runs as a persistent sub-agent'
        );
        expect(createSubAgent).not.toHaveBeenCalled();
        expect(executeSubAgent).not.toHaveBeenCalled();
      });
    });

    it('rejects when the name is already taken by a live child', async () => {
      const subagentTracker = new SubagentTracker({
        researcher: { conversation_id: 'existing-child', agent_id: 'test-agent' },
      });
      const createSubAgent = jest.fn();
      const conversationExists = jest.fn().mockResolvedValue(true);

      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker,
        conversationExists,
      });

      const { context } = createMockContext();
      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          mode: SubagentMode.persistent,
          name: 'researcher',
        },
        context
      );

      expect(conversationExists).toHaveBeenCalledWith('existing-child');
      expect(createSubAgent).not.toHaveBeenCalled();
      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(result.results[0].data).toEqual(
        expect.objectContaining({
          message: expect.stringContaining('already exists in this conversation'),
        })
      );
      // Tracker entry preserved.
      expect(subagentTracker.get('researcher')).toEqual({
        conversation_id: 'existing-child',
        agent_id: 'test-agent',
      });
    });

    it('recovers from a stale tracker entry when the child conversation no longer exists', async () => {
      const events$ = roundCompleteEvents$();
      const subagentTracker = new SubagentTracker({
        researcher: { conversation_id: 'stale-child', agent_id: 'test-agent' },
      });
      const createSubAgent = jest.fn().mockResolvedValue({
        executionId: 'new-exec',
        events$: events$.asObservable(),
      });
      const conversationExists = jest.fn().mockResolvedValue(false);

      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker,
        conversationExists,
      });

      const { context } = createMockContext();
      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          mode: SubagentMode.persistent,
          name: 'researcher',
        },
        context
      );

      expect(conversationExists).toHaveBeenCalledWith('stale-child');
      expect(createSubAgent).toHaveBeenCalled();
      // Tracker now points at the freshly created child, not the stale id.
      const newChildId = createSubAgent.mock.calls[0][0].conversationId as string;
      expect(subagentTracker.get('researcher')).toEqual({
        conversation_id: newChildId,
        agent_id: 'test-agent',
      });
      expect(newChildId).not.toBe('stale-child');
      expect(result.results[0].type).toBe(ToolResultType.other);
    });

    it('background persistent creation registers with backgroundExecutionService', async () => {
      const events$ = new ReplaySubject<ChatEvent>();
      const registerExecution = jest.fn();
      const subagentTracker = new SubagentTracker();
      const createSubAgent = jest.fn().mockResolvedValue({
        executionId: 'bg-child',
        events$: events$.asObservable(),
      });

      const tool = createSubagentTool({
        backgroundWakeEnabled: true,
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker,
        backgroundExecutionService: {
          registerExecution,
          getState: jest.fn(),
          hasPending: jest.fn(),
          checkForCompletions: jest.fn(),
        } as any,
      });

      const { context } = createMockContext();
      const result = await callHandler(
        tool,
        {
          description: 'bg',
          prompt: 'run in bg',
          mode: SubagentMode.persistent,
          name: 'bg-agent',
          run_in_background: true,
        },
        context
      );

      expect(result.results[0].data).toEqual({
        agent_execution_id: 'bg-child',
        mode: 'background',
        status: 'queued',
        trigger_mode: 'always',
      });
      expect(registerExecution).toHaveBeenCalledWith('bg-child', 'test-agent');
      expect(createSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ background: { parentTriggerMode: 'always' } })
      );
      expect(subagentTracker.get('bg-agent')).toBeDefined();

      events$.complete();
    });

    it('returns error when persistent creation is invoked without tracker or parent conversation', async () => {
      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        // No parentConversationId, no subagentTracker — persistent mode is unavailable.
      });

      const { context } = createMockContext();
      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          mode: SubagentMode.persistent,
        },
        context
      );

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(result.results[0].data).toEqual(
        expect.objectContaining({
          message: expect.stringContaining('not available'),
        })
      );
    });

    it('stores the raw _self sentinel on the tracker entry, not the resolved owner id', async () => {
      const events$ = roundCompleteEvents$();
      const createSubAgent = jest.fn().mockResolvedValue({
        executionId: 'child-exec',
        events$: events$.asObservable(),
      });
      const subagentTracker = new SubagentTracker();

      const tool = createSubagentTool({
        ownerAgentId: 'owner-real',
        allowedSubagents: [{ id: SELF_AGENT_ID, description: 'Self.' }],
        executionId: 'parent-exec',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        parentConversationId: 'parent-convo',
        subagentTracker,
        conversationExists: jest.fn().mockResolvedValue(false),
      });

      const { context } = createMockContext();
      await callHandler(
        tool,
        {
          agent_id: SELF_AGENT_ID,
          description: 'x',
          prompt: 'y',
          mode: SubagentMode.persistent,
          name: 'self-copy',
        },
        context
      );

      // Executor receives the resolved real id...
      expect(createSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'owner-real' })
      );
      // ...but the tracker keeps the sentinel so the reachability check in
      // send_message matches against the allowlist's own representation.
      expect(subagentTracker.get('self-copy')?.agent_id).toBe(SELF_AGENT_ID);
    });
  });

  describe('agent_id resolution and allowlist enforcement', () => {
    it('substitutes _self to ownerAgentId on the executor call', async () => {
      const events$ = new ReplaySubject<ChatEvent>();
      events$.next({
        type: ChatEventType.roundComplete,
        data: { round: mockRound },
      } as ChatEvent);
      events$.complete();

      const executeSubAgent = jest.fn().mockResolvedValue({
        executionId: 'sub-exec-id',
        events$: events$.asObservable(),
      });

      const tool = createSubagentTool({
        ownerAgentId: 'owner-real',
        allowedSubagents: [{ id: SELF_AGENT_ID, description: 'Self.' }],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });

      const { context } = createMockContext();
      await callHandler(tool, { agent_id: SELF_AGENT_ID, description: 't', prompt: 'p' }, context);

      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'owner-real' })
      );
    });

    it('passes a real agent_id through unchanged to the executor', async () => {
      const events$ = new ReplaySubject<ChatEvent>();
      events$.next({
        type: ChatEventType.roundComplete,
        data: { round: mockRound },
      } as ChatEvent);
      events$.complete();

      const executeSubAgent = jest.fn().mockResolvedValue({
        executionId: 'sub-exec-id',
        events$: events$.asObservable(),
      });

      const tool = createSubagentTool({
        ownerAgentId: 'owner-real',
        allowedSubagents: [{ id: 'coder', description: 'Coder.' }],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });

      const { context } = createMockContext();
      await callHandler(tool, { agent_id: 'coder', description: 't', prompt: 'p' }, context);

      expect(executeSubAgent).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'coder' }));
    });

    it('lists _self first in the description when present', () => {
      const tool = createSubagentTool({
        ownerAgentId: 'owner',
        allowedSubagents: [
          { id: 'coder', description: 'Writes code.' },
          { id: SELF_AGENT_ID, description: 'Self.' },
        ],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });
      const selfIdx = tool.description.indexOf(`- ${SELF_AGENT_ID}:`);
      const coderIdx = tool.description.indexOf('- coder:');
      expect(selfIdx).toBeGreaterThan(-1);
      expect(coderIdx).toBeGreaterThan(selfIdx);
    });

    it('rejects an agent_id outside the allowlist (defense-in-depth)', async () => {
      const executeSubAgent = jest.fn();
      const tool = createSubagentTool({
        ownerAgentId: 'owner',
        allowedSubagents: [{ id: 'coder', description: 'Coder.' }],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });

      const { context } = createMockContext();
      const result = await callHandler(
        tool,
        // Bypass the Zod enum by casting; the handler must reject on its own.
        { agent_id: 'evil' as unknown as string, description: 't', prompt: 'p' } as never,
        context
      );

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(result.results[0].data).toEqual(
        expect.objectContaining({
          message: expect.stringMatching(/not in this agent's allowlist/i),
        })
      );
      expect(executeSubAgent).not.toHaveBeenCalled();
    });
  });

  describe('write API grants', () => {
    const grantedApis: AutoApprovedApi[] = [
      { target: 'elasticsearch', api: 'indices.delete' },
      { target: 'kibana', api: 'alerting.delete-alerting-rule-id' },
    ];

    const requestedApis = {
      elasticsearch: ['indices.delete'],
      kibana: ['alerting.delete-alerting-rule-id'],
    };

    const completedEvents$ = () => {
      const events$ = new ReplaySubject<ChatEvent>();
      events$.next({
        type: ChatEventType.roundComplete,
        data: { round: mockRound },
      } as ChatEvent);
      events$.complete();
      return events$.asObservable();
    };

    const createTool = ({
      executeSubAgent = jest.fn(),
      createSubAgent = jest.fn(),
      subagentTracker,
      parentConversationId,
      childConversationExists = false,
      allowSelf = false,
      subagentApprovals,
      discoveryEnabled,
    }: {
      executeSubAgent?: jest.Mock;
      createSubAgent?: jest.Mock;
      subagentTracker?: SubagentTracker;
      parentConversationId?: string;
      childConversationExists?: boolean;
      allowSelf?: boolean;
      subagentApprovals?: AgentApprovals;
      discoveryEnabled?: boolean;
    } = {}) =>
      createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: allowSelf
          ? [{ id: SELF_AGENT_ID, description: 'Self.' }]
          : [{ id: 'test-agent', description: 'Test.', approvals: subagentApprovals }],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent,
          createSubAgent,
          sendToSubAgent: jest.fn(),
          getExecution: jest.fn(),
        },
        subagentTracker,
        parentConversationId,
        conversationExists: jest.fn().mockResolvedValue(childConversationExists),
        discoveryEnabled,
      });

    it('asks the user to confirm the grant before spawning the sub-agent', async () => {
      const executeSubAgent = jest.fn();
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();

      const result = await tool.handler(
        {
          agent_id: 'test-agent',
          description: 'rotate the index',
          prompt: 'Point the alias at a new index',
          auto_approved_apis: requestedApis,
        },
        context
      );

      expect(executeSubAgent).not.toHaveBeenCalled();
      expect(isToolHandlerInterruptReturn(result)).toBe(true);
      expect(prompts.askForConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'run_subagent.tool-call-id.auto_approved_apis',
          color: 'danger',
        })
      );
      const { message } = prompts.askForConfirmation.mock.calls[0][0];
      expect(message).toContain('create, modify, or delete data');
      expect(message).toContain('Elasticsearch: `indices.delete`');
      expect(message).toContain('Kibana: `alerting.delete-alerting-rule-id`');
      expect(message).toContain('If you deny, `test-agent` runs without access to these APIs.');
    });

    it('uses warning color and non-destructive wording when only non-destructive write APIs remain pending', async () => {
      const tool = createTool({
        subagentApprovals: {
          auto_approved_apis: { elasticsearch: ['indices.delete'] },
        },
      });
      const { context, prompts } = createMockContext();

      await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: {
            elasticsearch: ['indices.delete', 'indices.create'],
          },
        },
        context
      );

      expect(prompts.askForConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          color: 'warning',
          message: expect.stringContaining('Elasticsearch: `indices.create`'),
        })
      );
      expect(prompts.askForConfirmation.mock.calls[0][0].message).toContain(
        'create or modify data'
      );
    });

    it('names the agent behind the `_self` sentinel rather than the sentinel', async () => {
      const tool = createTool({ allowSelf: true });
      const { context, prompts } = createMockContext();

      await callHandler(
        tool,
        {
          agent_id: SELF_AGENT_ID,
          description: 'x',
          prompt: 'y',
          auto_approved_apis: requestedApis,
        },
        context
      );

      const { title, message } = prompts.askForConfirmation.mock.calls[0][0];
      expect(title).toContain('test-agent');
      expect(`${title}${message}`).not.toContain(SELF_AGENT_ID);
    });

    it('leaves a read-only API out of the prompt and the grant', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();
      prompts.checkConfirmationStatus.mockReturnValue({ status: ConfirmationStatus.accepted });

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: {
            elasticsearch: ['indices.delete'],
            kibana: ['agent-builder.get-agent-builder-agents-id'],
          },
        },
        context
      );

      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          autoApprovedApis: [{ target: 'elasticsearch', api: 'indices.delete' }],
        })
      );
      expect(result.results[0].data).toEqual(
        expect.objectContaining({
          api_access: 'granted',
          read_only_apis: [{ target: 'kibana', api: 'agent-builder.get-agent-builder-agents-id' }],
        })
      );
    });

    it('keeps a non-destructive write API in the prompt and the grant', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();
      prompts.checkConfirmationStatus.mockReturnValue({ status: ConfirmationStatus.accepted });

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: {
            elasticsearch: ['indices.create'],
          },
        },
        context
      );

      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          autoApprovedApis: [{ target: 'elasticsearch', api: 'indices.create' }],
        })
      );
      expect(result.results[0].data).toEqual(expect.objectContaining({ api_access: 'granted' }));
    });

    it('asks for nothing when every requested API is read-only', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: { kibana: ['agent-builder.get-agent-builder-agents-id'] },
        },
        context
      );

      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.not.objectContaining({ autoApprovedApis: expect.anything() })
      );
      expect(result.results[0].data).toEqual(
        expect.objectContaining({
          api_access: 'not_required',
          read_only_apis: [{ target: 'kibana', api: 'agent-builder.get-agent-builder-agents-id' }],
        })
      );
    });

    it('keeps a wildcard in the prompt rather than classifying what it covers', async () => {
      const tool = createTool();
      const { context, prompts } = createMockContext();

      await callHandler(
        tool,
        { description: 'x', prompt: 'y', auto_approved_apis: { elasticsearch: ['indices.*'] } },
        context
      );

      const { message } = prompts.askForConfirmation.mock.calls[0][0];
      expect(message).toContain('Elasticsearch: `indices.*`');
    });

    it('lists a selector once when the delegating agent repeats it', async () => {
      const executeSubAgent = jest.fn();
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();

      await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: { elasticsearch: ['indices.delete', 'indices.delete'] },
        },
        context
      );

      const { message } = prompts.askForConfirmation.mock.calls[0][0];
      expect(message).toContain('Elasticsearch: `indices.delete`');
      expect(message).not.toContain('`indices.delete`, `indices.delete`');
    });

    it('passes the approved grant to a transient sub-agent', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();
      prompts.checkConfirmationStatus.mockReturnValue({ status: ConfirmationStatus.accepted });

      const result = await callHandler(
        tool,
        { description: 'x', prompt: 'y', auto_approved_apis: requestedApis },
        context
      );

      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ autoApprovedApis: grantedApis })
      );
      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(result.results[0].data).toEqual(expect.objectContaining({ api_access: 'granted' }));
    });

    it('passes the approved grant to a persistent sub-agent', async () => {
      const createSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'child-exec', events$: completedEvents$() });
      const tool = createTool({
        createSubAgent,
        subagentTracker: new SubagentTracker(),
        parentConversationId: 'parent-convo',
      });
      const { context, prompts } = createMockContext();
      prompts.checkConfirmationStatus.mockReturnValue({ status: ConfirmationStatus.accepted });

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          mode: SubagentMode.persistent,
          name: 'rotator',
          auto_approved_apis: requestedApis,
        },
        context
      );

      expect(createSubAgent).toHaveBeenCalledWith(
        expect.objectContaining({ autoApprovedApis: grantedApis })
      );
      expect(result.results[0].data).toEqual(expect.objectContaining({ api_access: 'granted' }));
    });

    it('still runs the sub-agent without the grant once the user has denied it', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context } = createMockContext();
      context.prompts.checkConfirmationStatus.mockReturnValue({
        status: ConfirmationStatus.rejected,
      });

      const result = await callHandler(
        tool,
        { description: 'x', prompt: 'y', auto_approved_apis: requestedApis },
        context
      );

      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.not.objectContaining({ autoApprovedApis: expect.anything() })
      );
      expect(result.results[0].type).toBe(ToolResultType.other);
      expect(result.results[0].data).toEqual(expect.objectContaining({ api_access: 'denied' }));
    });

    it('reports the grant as unavailable when the delegating run has no user to ask', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext('selected-connector', { enabled: false });

      const result = await callHandler(
        tool,
        { description: 'x', prompt: 'y', auto_approved_apis: requestedApis },
        context
      );

      expect(prompts.checkConfirmationStatus).not.toHaveBeenCalled();
      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.not.objectContaining({ autoApprovedApis: expect.anything() })
      );
      expect(result.results[0].data).toEqual(
        expect.objectContaining({ api_access: 'unavailable' })
      );
    });

    it('skips the prompt for APIs the delegating run already carries', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      // A workflow step granted `indices.*`, which the executor already forwards to sub-agents.
      const { context, prompts } = createMockContext('selected-connector', {
        enabled: false,
        auto_approved_apis: [{ target: 'elasticsearch', api: 'indices.*' }],
      });

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: { elasticsearch: ['indices.delete'] },
        },
        context
      );

      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.not.objectContaining({ autoApprovedApis: expect.anything() })
      );
      expect(result.results[0].data).toEqual(expect.objectContaining({ api_access: 'granted' }));
    });

    it("skips the prompt for APIs the sub-agent's own defaults already cover", async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({
        executeSubAgent,
        subagentApprovals: { auto_approved_apis: { elasticsearch: ['indices.*'] } },
      });
      const { context, prompts } = createMockContext();

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: { elasticsearch: ['indices.delete'] },
        },
        context
      );

      expect(prompts.checkConfirmationStatus).not.toHaveBeenCalled();
      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.not.objectContaining({ autoApprovedApis: expect.anything() })
      );
      expect(result.results[0].data).toEqual(expect.objectContaining({ api_access: 'granted' }));
    });

    it("prompts only for the APIs the sub-agent's own defaults do not cover", async () => {
      const tool = createTool({
        subagentApprovals: { auto_approved_apis: { elasticsearch: ['indices.delete'] } },
      });
      const { context, prompts } = createMockContext();

      await callHandler(
        tool,
        { description: 'x', prompt: 'y', auto_approved_apis: requestedApis },
        context
      );

      const { message } = prompts.askForConfirmation.mock.calls[0][0];
      expect(message).toContain('Kibana: `alerting.delete-alerting-rule-id`');
      expect(message).not.toContain('`indices.delete`');
    });

    it('rejects an API identifier that exists on neither backend, without prompting', async () => {
      const executeSubAgent = jest.fn();
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          auto_approved_apis: { elasticsearch: ['indices.delete', 'indices.nope'] },
        },
        context
      );

      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(executeSubAgent).not.toHaveBeenCalled();
      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(result.results[0].data).toEqual(
        expect.objectContaining({
          message: expect.stringContaining('"indices.nope" (elasticsearch)'),
        })
      );
    });

    it.each([true, false])(
      'points at the discovery tool on an unknown API only when discovery is enabled (%s)',
      async (discoveryEnabled) => {
        const tool = createTool({ discoveryEnabled });
        const { context } = createMockContext();

        const result = await callHandler(
          tool,
          {
            description: 'x',
            prompt: 'y',
            auto_approved_apis: { elasticsearch: ['indices.nope'] },
          },
          context
        );

        expect(result.results[0].data.message.includes(internalTools.discoverApis)).toBe(
          discoveryEnabled
        );
      }
    );

    it('does not prompt for a grant when a persistent name is already taken', async () => {
      const createSubAgent = jest.fn();
      const tool = createTool({
        createSubAgent,
        subagentTracker: new SubagentTracker({
          rotator: { conversation_id: 'existing-child', agent_id: 'test-agent' },
        }),
        parentConversationId: 'parent-convo',
        childConversationExists: true,
      });
      const { context, prompts } = createMockContext();

      const result = await callHandler(
        tool,
        {
          description: 'x',
          prompt: 'y',
          mode: SubagentMode.persistent,
          name: 'rotator',
          auto_approved_apis: requestedApis,
        },
        context
      );

      expect(prompts.askForConfirmation).not.toHaveBeenCalled();
      expect(createSubAgent).not.toHaveBeenCalled();
      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(result.results[0].data).toEqual(
        expect.objectContaining({ message: expect.stringContaining('already exists') })
      );
    });

    it('leaves the sub-agent untouched when no grant is requested', async () => {
      const executeSubAgent = jest
        .fn()
        .mockResolvedValue({ executionId: 'sub-exec-id', events$: completedEvents$() });
      const tool = createTool({ executeSubAgent });
      const { context, prompts } = createMockContext();

      const result = await callHandler(tool, { description: 'x', prompt: 'y' }, context);

      expect(prompts.checkConfirmationStatus).not.toHaveBeenCalled();
      expect(executeSubAgent).toHaveBeenCalledWith(
        expect.not.objectContaining({ autoApprovedApis: expect.anything() })
      );
      expect(result.results[0].data).not.toHaveProperty('api_access');
    });
  });

  describe('transient-only mode', () => {
    const createTransientOnlyTool = () => {
      const executeSubAgent = jest.fn();
      const createSubAgent = jest.fn();
      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent,
          getExecution: jest.fn(),
          createSubAgent,
          sendToSubAgent: jest.fn(),
        },
        abortSignal: new AbortController().signal,
        parentConversationId: 'conversation-1',
        subagentTracker: new SubagentTracker(),
        transientOnly: true,
      });
      return { tool, executeSubAgent, createSubAgent };
    };

    it('refuses a persistent sub-agent without creating a child conversation', async () => {
      const { tool, createSubAgent } = createTransientOnlyTool();
      const { context } = createMockContext();

      const result = await callHandler(
        tool,
        { description: 'task', prompt: 'Do it', mode: SubagentMode.persistent, name: 'researcher' },
        context
      );

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(createSubAgent).not.toHaveBeenCalled();
    });

    it('refuses a background sub-agent', async () => {
      const { tool, executeSubAgent } = createTransientOnlyTool();
      const { context } = createMockContext();

      const result = await callHandler(
        tool,
        { description: 'task', prompt: 'Do it', run_in_background: true },
        context
      );

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(executeSubAgent).not.toHaveBeenCalled();
    });

    it('describes only transient foreground sub-agents', () => {
      const { tool } = createTransientOnlyTool();
      expect(tool.description).not.toContain('## Persistent sub-agents');
      expect(tool.description).not.toContain('## Running agents in the background');
      expect(tool.description).not.toContain('send_message');
      expect(tool.description).toContain('only transient, foreground sub-agents');
      expect(tool.description).toContain(
        'Persistent sub-agents listed in the conversation history cannot be reached from this execution.'
      );
    });

    it('keeps the full description by default', () => {
      const tool = createSubagentTool({
        ownerAgentId: 'test-agent',
        allowedSubagents: [{ id: 'test-agent', description: 'Test.' }],
        executionId: 'parent-exec-id',
        subAgentExecutor: {
          executeSubAgent: jest.fn(),
          getExecution: jest.fn(),
          createSubAgent: jest.fn(),
          sendToSubAgent: jest.fn(),
        },
      });
      expect(tool.description).toContain('## Persistent sub-agents');
      expect(tool.description).toContain('## Running agents in the background');
      expect(tool.description).not.toContain('only transient, foreground sub-agents');
    });
  });
});
