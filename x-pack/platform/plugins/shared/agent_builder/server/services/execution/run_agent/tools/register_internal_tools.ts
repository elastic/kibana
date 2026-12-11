/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AgentExecutionMode,
  agentBuilderDefaultAgentId,
  ToolOrigin,
  type AgentConfiguration,
  type ConversationTemplate,
  type MetadataFieldValue,
} from '@kbn/agent-builder-common';
import type { AgentHandlerContext } from '@kbn/agent-builder-server';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import type { ScopedRunner } from '@kbn/agent-builder-server/runner';
import { ToolManagerToolType } from '@kbn/agent-builder-server/runner';
import type { InternalSkillDefinition } from '@kbn/agent-builder-server/skills';
import { resolveAllowedSubagents } from '../../../agents/utils/resolve_allowed_subagents';
import { createSubagentTool } from './run_subagent';
import { createSendMessageTool } from './send_message';
import { createSleepTool } from './sleep';
import { createLoadSkillTool } from './load_skill';
import { createSearchRelevantSkillsTool } from './search_relevant_skills';
import { createAskUserQuestionTool } from './ask_user_question';
import { createReadFileTool } from './read_file';
import { createListFilesTool } from './list_files';
import { createBashTool } from './bash';
import { createExecuteDynamicTool } from './execute_dynamic_tool';
import { createRecallTool } from './recall';
import { createRememberTool } from './remember';
import { createForgetTool } from './forget';
import { createListParentAttachmentsTool } from './list_parent_attachments';
import { createGetParentAttachmentTool } from './get_parent_attachment';
import {
  createDiscoverApisTool,
  createDescribeApiTool,
  createDescribeApiTypeTool,
  createExecuteApiTool,
} from './api';
import { createSetConversationMetadataTool } from '../../../tools/builtin/set_conversation_metadata';
import { builtinToolToExecutable } from '../utils/select_tools';
import { getResolvedAiIndices } from '../utils/resolve_ai_index_catalog';
import type { BackgroundExecutionService } from '../background_execution_service';
import type { SubagentTracker } from '../subagent_tracker';
import type { AiIndexCatalogEntry, ResolvedCapabilities } from '../types';

export interface RegisterInternalToolsParams {
  context: AgentHandlerContext;
  agentId?: string;
  executionId?: string;
  abortSignal?: AbortSignal;
  backgroundExecutionService: BackgroundExecutionService;
  /** Callback to patch key/value updates into the active conversation's metadata. */
  updateConversationMetadata?: (updates: Record<string, MetadataFieldValue>) => Promise<unknown>;
  /** Active conversation template, used to validate values written by the LLM. */
  conversationTemplate?: ConversationTemplate;
  /** The agent's resolved skills. When empty, neither `load_skill` nor `search_relevant_skills` is registered. */
  filteredSkills: InternalSkillDefinition[];
  /**
   * Effective on/off for context-aware skill filtering (flag AND a dedicated fast model configured).
   * Gates registration of `search_relevant_skills` — not the raw `experimentalFeatures.relevantSkills`
   * flag, since the tool also relies on the fast model.
   */
  relevantSkillsEnabled: boolean;
  /**
   * Id of the conversation this run belongs to. `run_subagent` passes it for persistent-mode
   * creations, and `remember` saves memories against it.
   */
  parentConversationId?: string;
  /** Whether the run is on a thread: it cannot spawn sub-agents and gets the parent attachment tools. */
  isThread?: boolean;
  /** Round-local persistent sub-agent tracker. */
  subagentTracker: SubagentTracker;
  /** Existence probe for stale-entry recovery in persistent `run_subagent`. */
  conversationExists: (conversationId: string) => Promise<boolean>;
  /**
   * The executing agent's configuration, with runtime overrides applied and merged with its
   * agent type's base configuration. Consulted for config-driven tool decisions such as the
   * `subagent_ids` allowlist that gates `run_subagent` / `send_message` / `sleep`.
   */
  agentConfiguration: AgentConfiguration;
  /** Built-in capabilities this agent has on. `apiTools` gates the API tools. */
  capabilities: ResolvedCapabilities;
  /** Whether this run offers memory tools, as decided by `areMemoryToolsEnabled`. */
  memoryToolsEnabled: boolean;
  /**
   * The agent's AI index catalog. `recall` is limited to the resolved entries, `remember` to the
   * resolved entries that take memories.
   */
  aiIndexCatalog?: AiIndexCatalogEntry[];
}

/**
 * Registers internal builtin tools (sub-agent, sleep, load_skill, API tools, memory tools) into the
 * active ToolManager, gated by their respective experimental-features flags, the agent's
 * capabilities, execution-mode constraints, for the skill tools, the run having at least
 * one skill and, for the memory tools, the run offering them and a resolved AI index.
 */
export const registerInternalTools = async ({
  context,
  agentId,
  executionId,
  abortSignal,
  backgroundExecutionService,
  updateConversationMetadata,
  conversationTemplate,
  filteredSkills,
  relevantSkillsEnabled,
  parentConversationId,
  isThread = false,
  subagentTracker,
  conversationExists,
  agentConfiguration,
  capabilities,
  memoryToolsEnabled,
  aiIndexCatalog,
}: RegisterInternalToolsParams): Promise<void> => {
  const {
    toolManager,
    runner,
    logger,
    modelProvider,
    experimentalFeatures,
    executionMode,
    interactivity,
    defaultModel,
    subAgentExecutor,
    agentRegistry,
    analyticsService,
    trackingService,
    filesystemService,
    bashService,
    selfClient,
    parentExecutionId,
    conversationAccess,
    contextEngine,
    parentAttachments,
    attachments: attachmentsService,
    request,
    spaceId,
  } = context;

  // Sub-agent spawning is reserved for top-level, non-standalone runs outside threads
  const canSpawnSubagents =
    executionMode !== AgentExecutionMode.standalone && !parentExecutionId && !isThread;
  const interactive = interactivity.enabled;

  const tools: Array<InternalBuiltinToolDefinition<any>> = [];

  // Filesystem — read_file and list_files are always on; bash needs the FF and the `bash_tool` capability.
  tools.push(createReadFileTool({ filesystemService }));
  tools.push(createListFilesTool({ filesystemService }));
  if (experimentalFeatures.bash && capabilities.bashTool && bashService) {
    tools.push(createBashTool({ bashService }));
  }

  // HTTP API introspection/invocation — on unless the agent's `api_tools` capability is off;
  // discovery also needs the FF.
  const discoveryEnabled = experimentalFeatures.apiDiscovery && capabilities.apiTools;
  if (capabilities.apiTools) {
    tools.push(createDescribeApiTool({ discoveryEnabled }));
    tools.push(createDescribeApiTypeTool({ discoveryEnabled }));
    tools.push(createExecuteApiTool({ selfClient, discoveryEnabled }));
    if (discoveryEnabled) {
      tools.push(createDiscoverApisTool());
    }
  }

  // run_subagent + send_message + sleep — reserved for top-level runs (see
  // `canSpawnSubagents` above for why sub-agents can't nest-spawn).
  // All three share the same registration gate: the parent agent's resolved
  // `subagent_ids` allowlist must be non-empty. Per-call reachability for
  // `send_message` is enforced in the handler (§3.5 of the design).
  if (canSpawnSubagents) {
    const allowedSubagents = await resolveAllowedSubagents({
      configuredIds: agentConfiguration.subagent_ids ?? [],
      agentRegistry,
      logger,
    });

    if (allowedSubagents.length > 0) {
      const allowedIds = new Set(allowedSubagents.map((a) => a.id));
      const inferenceFeatureIdBySubagent = new Map(
        allowedSubagents.map(({ id, inferenceFeatureId }) => [id, inferenceFeatureId])
      );
      const ownerAgentId = agentId ?? agentBuilderDefaultAgentId;

      tools.push(
        createSubagentTool({
          ownerAgentId,
          allowedSubagents,
          executionId: executionId ?? '',
          parentModel: defaultModel,
          subAgentExecutor,
          abortSignal,
          backgroundExecutionService,
          parentConversationId,
          subagentTracker,
          conversationExists,
          transientOnly: conversationAccess !== 'readWrite',
          discoveryEnabled,
          backgroundWakeEnabled: experimentalFeatures.backgroundWake,
        })
      );
      // send_message and sleep only serve persistent and background sub-agents.
      if (conversationAccess === 'readWrite') {
        tools.push(
          createSendMessageTool({
            agentId: ownerAgentId,
            executionId: executionId ?? '',
            parentModel: defaultModel,
            subAgentExecutor,
            abortSignal,
            backgroundExecutionService,
            subagentTracker,
            allowedIds,
            inferenceFeatureIdBySubagent,
            backgroundWakeEnabled: experimentalFeatures.backgroundWake,
          })
        );
        tools.push(createSleepTool());
      }
    }
  }

  // ask_user_question — not available in standalone mode.
  if (interactive) {
    tools.push(createAskUserQuestionTool());
  }

  // load_skill — gated on the skills feature and on the run having at least one skill.
  if (experimentalFeatures.skills && filteredSkills.length > 0) {
    tools.push(
      createLoadSkillTool({
        analyticsService,
        trackingService,
        dynamicToolsEnabled: experimentalFeatures.dynamicTools,
      })
    );
  }

  // set_conversation_metadata — only when both callback and template are wired.
  if (updateConversationMetadata && conversationTemplate) {
    tools.push(
      createSetConversationMetadataTool({
        updateConversationMetadata,
        template: conversationTemplate,
      })
    );
  }

  // Parent attachment tools — threads only, under the same capability as the attachment tools.
  // Offered even when the parent is gone, so the agent is told so instead of looking for
  // attachments it cannot find.
  if (isThread && capabilities.attachmentTools) {
    tools.push(createListParentAttachmentsTool({ parentAttachments }));
    tools.push(
      createGetParentAttachmentTool({
        parentAttachments,
        attachmentsService,
        formatContext: { request, spaceId },
      })
    );
  }

  // search_relevant_skills — context-aware skill discovery. Gated on the effective enablement
  // (flag AND a dedicated fast model), since the tool relies on the fast model too, and on the
  // run having at least one skill to search.
  if (relevantSkillsEnabled && filteredSkills.length > 0) {
    tools.push(
      createSearchRelevantSkillsTool({ modelProvider, filteredSkills, logger, abortSignal })
    );
  }

  // recall — searches the AI indices the prompt lists (the agent's own that resolved for the
  // caller) and the user's saved memories.
  const recallAiIndexIds = getResolvedAiIndices(aiIndexCatalog ?? []).map(({ id }) => id);
  if (memoryToolsEnabled && recallAiIndexIds.length > 0) {
    tools.push(createRecallTool({ contextEngine, aiIndexIds: recallAiIndexIds }));
  }

  // The conversation of this run, not of a parent run. A transient sub-agent has none.
  const conversationId = parentConversationId;

  // remember and forget — always offered together, for the resolved AI indices that take memories.
  // Context Engine refuses a managed AI index, and a memory belongs to a conversation.
  const rememberAiIndexIds = getResolvedAiIndices(aiIndexCatalog ?? [])
    .filter(({ memoryEnabled }) => memoryEnabled)
    .map(({ id }) => id);
  if (memoryToolsEnabled && rememberAiIndexIds.length > 0 && conversationId) {
    tools.push(
      createRememberTool({
        contextEngine,
        sessionId: conversationId,
        aiIndexIds: rememberAiIndexIds,
      })
    );
    tools.push(createForgetTool({ contextEngine }));
  }

  await toolManager.addTools({
    type: ToolManagerToolType.executable,
    tools: [
      ...tools.map((tool) => ({
        ...builtinToolToExecutable({ tool, runner: runner as ScopedRunner }),
        origin: ToolOrigin.internal,
      })),
      ...(experimentalFeatures.dynamicTools ? [createExecuteDynamicTool({ toolManager })] : []),
    ],
    logger,
  });
};
