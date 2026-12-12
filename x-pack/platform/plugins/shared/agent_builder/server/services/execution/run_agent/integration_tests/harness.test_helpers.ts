/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Scenario harness for `runDefaultAgentMode`: the real runner, agent handler context, graph,
 * tool manager, tools service, skill service, attachment state and prompts run against an
 * in-memory conversation; only the model is scripted and Elasticsearch and the Kibana core
 * services are mocked. Run with:
 *
 *   node scripts/jest_integration --config x-pack/platform/plugins/shared/agent_builder/jest.integration.config.js \
 *     x-pack/platform/plugins/shared/agent_builder/server/services/execution/run_agent/integration_tests
 */

import { escapeRegExp } from 'lodash';
import { lastValueFrom, of } from 'rxjs';
import { MessageRole, type Message } from '@kbn/inference-common';
import type { ZodObject } from '@kbn/zod/v4';
import type {
  AgentConfiguration,
  ChatAgentEvent,
  Conversation,
  ConversationRound,
  ConverseInput,
} from '@kbn/agent-builder-common';
import {
  CONVERSATION_SCHEMA_VERSION,
  ToolType,
  isRoundCompleteEvent,
  roundUserMessageEventId,
} from '@kbn/agent-builder-common';
import type { Attachment } from '@kbn/agent-builder-common/attachments';
import type { ToolHandlerContext, ToolHandlerReturn } from '@kbn/agent-builder-server';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import type { SkillDefinition } from '@kbn/agent-builder-server/skills';
import { loggerMock } from '@kbn/logging-mocks';
import { configSchema } from '../../../../config';
import { createScopedRunnerDepsMock } from '../../../../test_utils/runner';
import { createEmptyConversation } from '../../../../test_utils/conversations';
import {
  createConversationStore,
  type ConversationStore,
} from '../../../../test_utils/conversation_store';
import {
  createScriptedChatModel,
  scriptedConnector,
  type ModelCall,
  type ScriptedChatModel,
  type ScriptedResponse,
} from '../../../../test_utils/scripted_chat_model';
import { AttachmentServiceImpl } from '../../../attachments/attachment_service';
import { createPrincipalKeyResolver } from '../../../common/principal_key';
import { createSkillService } from '../../../skills';
import { ToolsService } from '../../../tools/tools_service';
import { createAgentHandlerContext } from '../../runner/run_agent';
import { RunnerManager } from '../../runner/runner';
import { createSkillsStore } from '../../runner/store/volumes/skills/skills_store';
import { createResultStore } from '../../runner/store/volumes/tool_results/tool_result_store';
import { createPromptManager } from '../../runner/utils/prompts';
import { createEmptyRunContext, forkContextForAgentRun } from '../../runner/utils/run_context';
import { createConversationStateManager } from '../../runner/utils/state_manager';
import { createToolManager } from '../../runner/utils/tool_manager';
import { createSkillLoadLog } from '../../runner/utils/skill_load_log';
import {
  appendRoundTerminated$,
  persistUserMessage,
  type ConversationWithOperation,
} from '../../utils/conversations';
import { runDefaultAgentMode } from '../run_chat_agent';

/** A tool a scenario provides: the same shape whether it is a registry tool or bound to an attachment. */
export interface ScenarioTool {
  id: string;
  description: string;
  schema: ZodObject<any>;
  handler: (
    params: any,
    context: ToolHandlerContext
  ) => ToolHandlerReturn | Promise<ToolHandlerReturn>;
}

/** An attachment type a scenario registers. */
export interface ScenarioAttachmentType {
  id: string;
  /** What the agent is told about the type (`getAgentDescription`). */
  description?: string;
  /** The registry tool ids the type declares (`getTools`). */
  tools?: string[];
  /** The tools bound to one attachment (`getBoundedTools`). */
  boundedTools?: (attachment: Attachment) => ScenarioTool[];
  /** The text the attachment renders as; its data as JSON by default. */
  representation?: (attachment: Attachment) => string;
}

/** A skill a scenario registers; the agent's configuration selects it. */
export interface ScenarioSkill {
  id: string;
  /** The name `load_skill` takes. */
  name: string;
  description?: string;
  content?: string;
  /** The registry tool ids loading the skill registers (`getRegistryTools`). */
  tools?: string[];
}

export interface ScenarioOptions {
  /** Registry tools, listed by the tool provider; the agent's configuration selects them all. */
  tools?: ScenarioTool[];
  /**
   * Registry tools the agent's configuration leaves out: reachable through an attachment type or
   * a skill.
   */
  unselectedTools?: ScenarioTool[];
  attachmentTypes?: ScenarioAttachmentType[];
  /** Skills the agent's configuration selects; any turns the skills feature on (`load_skill`). */
  skills?: ScenarioSkill[];
  agentConfiguration?: Partial<AgentConfiguration>;
  /** The conversation stored before the first turn; empty by default. */
  conversation?: Conversation;
}

export interface TurnResult {
  round: ConversationRound;
  /** The events the run emitted. */
  events: ChatAgentEvent[];
  /** The research calls of this turn. */
  calls: ModelCall[];
  /** The conversation as stored after the turn. */
  conversation: ConversationWithOperation;
}

export interface Scenario {
  model: ScriptedChatModel;
  store: ConversationStore;
  /** Runs one turn: stores the input, runs the agent on the stored conversation, stores the round. */
  turn: (input: string | ConverseInput, responses?: ScriptedResponse[]) => Promise<TurnResult>;
}

const author = { id: 'user-1', username: 'alice' };
const agentId = 'scenario-agent';

/**
 * Asserts each call sends the previous call's system prompt and messages, with new messages only
 * appended, so the prompt cache prefix holds.
 */
export const expectAppendOnly = (calls: ModelCall[]): void => {
  calls.forEach((call, index) => {
    if (index === 0) {
      return;
    }
    const previous = calls[index - 1];
    expect(call.system).toEqual(previous.system);
    expect(call.messages.slice(0, previous.messages.length)).toEqual(previous.messages);
  });
};

/** The text of one message as the model reads it. */
export const messageText = (message: Message): string => {
  switch (message.role) {
    case MessageRole.User:
      return typeof message.content === 'string'
        ? message.content
        : message.content
            .map((part) => (part.type === 'text' ? part.text : `[image ${part.source.mimeType}]`))
            .join('\n');
    case MessageRole.Assistant:
      return message.content ?? '';
    case MessageRole.Tool:
      return typeof message.response === 'string'
        ? message.response
        : JSON.stringify(message.response);
  }
};

/** The text of a call's system prompt and messages, for `toContain` checks. */
export const messagesText = (call: ModelCall): string =>
  [call.system ?? '', ...call.messages.map(messageText)].join('\n');

/** How many times the text carries the definition of a dynamic tool. */
export const dynamicToolDefinitionCount = (text: string, toolId: string): number =>
  (text.match(new RegExp(`"tool_id":\\s*"${escapeRegExp(toolId)}"`, 'g')) ?? []).length;

export const createScenario = (options: ScenarioOptions = {}): Scenario => {
  const model = createScriptedChatModel();
  const store = createConversationStore(
    options.conversation ??
      createEmptyConversation({
        id: 'conversation-1',
        agent_id: agentId,
        user: author,
        schema_version: CONVERSATION_SCHEMA_VERSION,
        events: [],
      })
  );
  const selectedTools = options.tools ?? [];
  const toolsService = new ToolsService();
  toolsService.setup({ logger: loggerMock.create(), config: configSchema.validate({}) });
  for (const tool of [...selectedTools, ...(options.unselectedTools ?? [])]) {
    // registered on the registry itself: `setup().register` only takes allow-listed ids
    toolsService['builtinRegistry'].register(toRegistration(tool));
  }
  const skills = (options.skills ?? []).map(toSkillDefinition);
  const skillService = createSkillService();
  let skillsRegistered: Promise<unknown> | undefined;
  const agentConfiguration: AgentConfiguration = {
    instructions: '',
    tools: [{ tool_ids: selectedTools.map((tool) => tool.id) }],
    skill_ids: skills.map((skill) => skill.id),
    enable_elastic_capabilities: false,
    ...options.agentConfiguration,
  };
  const attachmentService = new AttachmentServiceImpl();
  for (const type of options.attachmentTypes ?? []) {
    // registered on the registry itself: `setup().registerType` only takes allow-listed ids
    attachmentService.attachmentTypeRegistry.register(toTypeDefinition(type));
  }
  let turnCount = 0;

  const turn: Scenario['turn'] = async (input, responses = []) => {
    model.respond(...responses);
    turnCount += 1;
    const roundId = `round-${turnCount}`;
    const receivedAt = new Date(Date.UTC(2026, 0, 1, 0, turnCount));
    const nextInput: ConverseInput = typeof input === 'string' ? { message: input } : input;

    // the message is stored on receipt, before the run reads the conversation
    await persistUserMessage({
      conversation: store.read(),
      conversationClient: store.client,
      eventId: roundUserMessageEventId(roundId),
      receivedAt,
      input: nextInput,
      author,
    });
    const received = store.read();

    // the runner's deps: Kibana core and plugin services mocked, everything of ours real
    const deps = createScopedRunnerDepsMock();
    const attachmentsStart = attachmentService.start({
      savedObjects: deps.savedObjects,
      spaces: deps.spaces,
    });
    jest.mocked(deps.modelProvider.getDefaultModel).mockResolvedValue({
      chatModel: model.chatModel,
      connector: scriptedConnector,
    } as any);
    jest.mocked(deps.conversationService.getScopedClient).mockResolvedValue(store.client as any);
    // the real tools and skill services; Elasticsearch, mocked, stores no persisted tool or skill
    deps.elasticsearch.client.asInternalUser.search.mockResolvedValue({
      hits: { hits: [] },
    } as any);
    const getPrincipalKey = createPrincipalKeyResolver({ security: deps.security });
    const toolsStart = toolsService.start({
      // only `registry.execute` reads it; a run executes its tools through the run's own runner
      getRunner: () => {
        throw new Error('the scenario tools service has no runner');
      },
      elasticsearch: deps.elasticsearch,
      spaces: deps.spaces,
      uiSettings: deps.uiSettings,
      savedObjects: deps.savedObjects,
      actions: deps.actions,
      security: deps.security,
      securityPlugin: undefined,
      getPrincipalKey,
    });
    const skillsStart = skillService.start({
      elasticsearch: deps.elasticsearch,
      spaces: deps.spaces,
      logger: deps.logger,
      getToolRegistry: toolsStart.getRegistry,
      uiSettings: deps.uiSettings,
      savedObjects: deps.savedObjects,
      getPrincipalKey,
    });
    // registered at start, as a plugin registers a skill after setup: `setup().registerSkill`
    // only takes allow-listed ids
    await (skillsRegistered ??= Promise.all(
      skills.map((skill) => skillsStart.registerSkill(skill))
    ));
    const manager = new RunnerManager(
      {
        ...deps,
        toolsService: toolsStart,
        skillServiceStart: skillsStart,
        experimentalFeatures: { ...deps.experimentalFeatures, skills: skills.length > 0 },
        toolManager: createToolManager(),
        attachmentsService: attachmentsStart,
        attachmentStateManager: attachmentsStart.createStateManager(received.attachments ?? []),
        resultStore: createResultStore({ conversation: received }),
        skillsStore: createSkillsStore({ skills: [] }),
        skillLoads: createSkillLoadLog(),
        promptManager: createPromptManager(),
        stateManager: createConversationStateManager(received),
        agentConfiguration,
      },
      forkContextForAgentRun({
        parentContext: createEmptyRunContext(),
        agentId,
        conversationId: received.id,
      })
    );

    const events: ChatAgentEvent[] = [];
    const context = await createAgentHandlerContext({
      agentExecutionParams: {
        agentId,
        agentParams: { nextInput, conversation: received },
        onEvent: (event) => {
          events.push(event);
        },
      },
      manager,
    });

    const callsBefore = model.calls.length;
    const { round } = await runDefaultAgentMode(
      {
        nextInput,
        conversation: received,
        agentConfiguration,
        agentId,
        roundId,
        author,
        startTime: receivedAt,
      },
      context
    );

    const roundComplete = events.find(isRoundCompleteEvent);
    if (!roundComplete) {
      throw new Error('expected a round_complete event');
    }
    await lastValueFrom(
      appendRoundTerminated$({
        conversation: received,
        conversationClient: store.client,
        roundCompletedEvents$: of(roundComplete),
        releaseExecutionId: `exec-${turnCount}`,
      })
    );

    return {
      round,
      events,
      calls: model.calls.slice(callsBefore),
      conversation: store.read(),
    };
  };

  return { model, store, turn };
};

/** A scenario tool as a builtin tool registration, the shape the registry and attachments convert. */
const toRegistration = (tool: ScenarioTool): BuiltinToolDefinition => ({
  id: tool.id,
  type: ToolType.builtin,
  description: tool.description,
  tags: [],
  schema: tool.schema,
  handler: tool.handler,
  annotations: {
    title: tool.id,
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
});

const toSkillDefinition = (skill: ScenarioSkill): SkillDefinition =>
  ({
    id: skill.id,
    name: skill.name,
    basePath: 'skills/platform',
    description: skill.description ?? `The ${skill.name} skill.`,
    content: skill.content ?? `How to use the ${skill.name} skill.`,
    getRegistryTools: () => skill.tools ?? [],
  }) as SkillDefinition;

const toTypeDefinition = (type: ScenarioAttachmentType): AttachmentTypeDefinition =>
  ({
    id: type.id,
    validate: (input: unknown) => ({ valid: true, data: input }),
    format: (attachment: Attachment) => ({
      getRepresentation: () => ({
        type: 'text',
        value: type.representation?.(attachment) ?? JSON.stringify(attachment.data),
      }),
      ...(type.boundedTools
        ? { getBoundedTools: () => type.boundedTools!(attachment).map(toRegistration) }
        : {}),
    }),
    getAgentDescription: () => type.description ?? `A ${type.id} attachment.`,
    getTools: () => type.tools ?? [],
  }) as unknown as AttachmentTypeDefinition;
