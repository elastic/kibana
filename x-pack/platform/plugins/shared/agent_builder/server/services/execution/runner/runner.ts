/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserIdAndName } from '@kbn/agent-builder-common';
import type { Logger } from '@kbn/logging';
import type { ElasticsearchServiceStart } from '@kbn/core-elasticsearch-server';
import type { HttpServiceStart, KibanaRequest } from '@kbn/core-http-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import type { SavedObjectsServiceStart } from '@kbn/core-saved-objects-server';
import type { UiSettingsServiceStart } from '@kbn/core-ui-settings-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import type {
  ChatCompletionReasoningEffort,
  ConnectorTelemetryMetadata,
} from '@kbn/inference-common';
import type { AgentConfiguration, Conversation, ConverseInput } from '@kbn/agent-builder-common';
import {
  AgentExecutionMode,
  createBadRequestError,
  createInternalError,
  createNonInteractiveConfig,
  isAgentBuilderError,
  isThread,
  normalizeInteractive,
} from '@kbn/agent-builder-common';
import type { InteractivityConfig } from '@kbn/agent-builder-common';
import { findUnknownApis, formatUnknownApis } from '@kbn/agent-builder-common/apis/known_apis';
import type { PromptStorageState } from '@kbn/agent-builder-common/agents/prompts';
import type {
  ExperimentalFeatures,
  HooksServiceStart,
  ModelProvider,
  ModelSource,
  RunAgentReturn,
  RunContext,
  RunApprovals,
  RunToolReturn,
  ScopedRunner,
  ScopedRunnerRunAgentParams,
  SubAgentExecutor,
  WritableToolResultStore,
  ExecutionConversationAccess,
} from '@kbn/agent-builder-server';
import {
  AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID,
  AGENT_BUILDER_BASH_SUPPORT_SETTING_ID,
  AGENT_BUILDER_API_DISCOVERY_SETTING_ID,
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
  AGENT_BUILDER_TOOL_TIMEOUT_ENABLED_SETTING_ID,
  AGENT_BUILDER_TOOL_TIMEOUT_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { DeductiveRuntimeConfig } from '@kbn/agent-builder-server/agents';
import type {
  ConversationStateManager,
  PromptManager,
  ScopedRunnerRunInternalToolParams,
  ScopedRunnerRunToolsParams,
  ToolManager,
  WritableSkillsStore,
  SkillLoadLog,
} from '@kbn/agent-builder-server/runner';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { createAttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import type { AgentExecutionService, ExecutionRunAs } from '@kbn/agent-builder-server/execution';
import { DEDUCTIVE_AGENT_ID, getDeductiveConfig } from '../run_agent/deductive/config';
import type { ToolsServiceStart } from '../../tools';
import type { AgentsServiceStart } from '../../agents';
import type { ConversationService } from '../../conversation';
import type { AttachmentServiceStart } from '../../attachments';
import type { RendererServiceStart } from '../../renderers';
import type { ConversationEventsServiceStart } from '../../conversation_events';
import type { ModelProviderFactoryFn } from './model_provider';
import type { InternalRunner } from './types';
import { connectorModelSource } from './model_provider';
import type { AnalyticsService, TrackingService } from '../../../telemetry';
import {
  createConversationStateManager,
  createEmptyRunContext,
  createSkillLoadLog,
  createSubAgentExecutor,
  createToolManager,
} from './utils';
import { createPromptManager, getAgentPromptStorageState } from './utils/prompts';
import { runInternalTool, runTool } from './run_tool';
import { runAgent } from './run_agent';
import { createResultStore } from './store/volumes/tool_results/tool_result_store';
import { createSkillsStore } from './store/volumes/skills/skills_store';
import type { SkillServiceStart } from '../../skills';
import type { PluginsServiceStart } from '../../plugins/plugin_service';
import type { ConversationTemplatesServiceStart } from '../../conversation/templates';
import type { DeploymentInfo } from '../../../utils/deployment_info';

export interface CreateScopedRunnerDeps {
  // core services
  elasticsearch: ElasticsearchServiceStart;
  http: HttpServiceStart;
  security: SecurityServiceStart;
  savedObjects: SavedObjectsServiceStart;
  uiSettings: UiSettingsServiceStart;
  // external plugin deps
  spaces: SpacesPluginStart | undefined;
  actions: ActionsPluginStart;
  licensing: LicensingPluginStart;
  contextEngine?: ContextEnginePluginStart;
  // internal service deps
  modelProvider: ModelProvider;
  toolsService: ToolsServiceStart;
  agentsService: AgentsServiceStart;
  conversationService: ConversationService;
  attachmentsService: AttachmentServiceStart;
  renderersService: RendererServiceStart;
  conversationEventsService: ConversationEventsServiceStart;
  conversationTemplates: ConversationTemplatesServiceStart;
  promptManager: PromptManager;
  stateManager: ConversationStateManager;
  trackingService?: TrackingService;
  analyticsService?: AnalyticsService;
  hooks: HooksServiceStart;
  // other deps
  logger: Logger;
  request: KibanaRequest;
  /**
   * The identity conversation writes are attributed to when it differs from the request's
   * principal, as when the request carries a bound service account's credential.
   */
  owner?: UserIdAndName;
  /** Service account the execution runs as; see {@link RunAgentParams.runAs}. */
  runAs?: ExecutionRunAs;
  /** Where this run's default model comes from; undefined leaves the provider on its own default. */
  defaultModel?: ModelSource;
  /**
   * Optional CPS project routing expression scoping this run's search tools to a set of projects
   * Defaults to space-level routing (all linked projects in the current space) when omitted.
   */
  projectRouting?: string;
  /**
   * Optional abort signal for the run (e.g. from the request).
   * Propagated to hooks so they can respect cancellation.
   */
  abortSignal?: AbortSignal;
  // context-aware deps
  resultStore: WritableToolResultStore;
  skillsStore: WritableSkillsStore;
  skillLoads: SkillLoadLog;
  attachmentStateManager: AttachmentStateManager;
  skillServiceStart: SkillServiceStart;
  pluginsServiceStart: PluginsServiceStart;
  toolManager: ToolManager;
  /** Execution mode for this runner context. */
  executionMode: AgentExecutionMode;
  /** Canonical interactivity config for this runner context. */
  interactivity: InteractivityConfig;
  /** Id of the parent execution that spawned this one, if any. */
  parentExecutionId?: string;
  /** The conversation this one is a thread of, when it is a thread and its parent could be read. */
  parentConversation?: Conversation;
  /** How this run relates to its conversation. */
  conversationAccess: ExecutionConversationAccess;
  /** Sub-agent executor for spawning child executions. */
  subAgentExecutor: SubAgentExecutor;
  /**
   * The workflow run whose `ai.agent` step started this run, if any. Kept so a sub-agent executor
   * rebuilt for an agent run (see `runAgent`) still passes it on to the sub-agents it spawns.
   */
  workflowExecutionId?: string;
  /** Root execution of the run tree, read from the execution document; nested runs keep it. */
  rootExecutionId?: string;
  /** Lazy getter for the execution service. */
  getExecutionService: () => AgentExecutionService;
  /** Experimental features enabled for this runner context. */
  experimentalFeatures: ExperimentalFeatures;
  /**
   * Tool execution timeout from the `agentBuilder:toolTimeout` space setting. Absent unless
   * `agentBuilder:toolTimeoutEnabled` is on.
   */
  toolTimeoutMs?: number;
  /** The effective agent configuration for the current run (with overrides applied). */
  agentConfiguration?: AgentConfiguration;
  /**
   * Resolved runtime configuration for the external Deductive execution path.
   * Populated only for the `deductive.ai` agent when the deployment opted in.
   */
  deductive?: DeductiveRuntimeConfig;
  /** Static deployment information exposed to agents. */
  deploymentInfo: DeploymentInfo;
  /**
   * `xpack.agentBuilder.deductive.register` for this deployment. One half of the
   * Deductive double switch; the other is the `agentBuilder:deductiveEnabled` setting.
   */
  deductiveRegister: boolean;
}

export type CreateRunnerDeps = Omit<
  CreateScopedRunnerDeps,
  | 'request'
  | 'defaultModel'
  | 'projectRouting'
  | 'resultStore'
  | 'skillsStore'
  | 'skillLoads'
  | 'attachmentStateManager'
  | 'modelProvider'
  | 'promptManager'
  | 'stateManager'
  | 'toolManager'
  | 'subAgentExecutor'
  | 'workflowExecutionId'
  | 'rootExecutionId'
  | 'executionMode'
  | 'interactivity'
  | 'parentExecutionId'
  | 'parentConversation'
  | 'conversationAccess'
  | 'experimentalFeatures'
  | 'toolTimeoutMs'
> & {
  modelProviderFactory: ModelProviderFactoryFn;
};

const toToolRunInteractivity = (approvals?: RunApprovals): InteractivityConfig => {
  const unknownApis = findUnknownApis(approvals?.autoApprovedApis ?? []);
  if (unknownApis.length > 0) {
    throw createBadRequestError(
      `Unknown auto_approved_apis: ${formatUnknownApis(
        unknownApis
      )}. Each entry must name an API that exists on its target.`
    );
  }
  return createNonInteractiveConfig(approvals?.autoApprovedApis);
};

export class RunnerManager {
  public readonly deps: CreateScopedRunnerDeps;
  public readonly context: RunContext;

  constructor(deps: CreateScopedRunnerDeps, context?: RunContext) {
    this.deps = deps;
    this.context = context ?? createEmptyRunContext();
  }

  // arrow function is required, risks of loosing context when passed down as handler.
  getRunner = (): ScopedRunner => {
    return {
      runTool: <TParams = Record<string, unknown>>(
        toolExecutionParams: ScopedRunnerRunToolsParams<TParams>
      ): Promise<RunToolReturn> => {
        try {
          return runTool<TParams>({ toolExecutionParams, parentManager: this });
        } catch (e) {
          if (isAgentBuilderError(e)) {
            throw e;
          } else {
            throw createInternalError(e.message);
          }
        }
      },
      runInternalTool: <TParams = Record<string, unknown>>(
        toolExecutionParams: ScopedRunnerRunInternalToolParams<TParams>
      ): Promise<RunToolReturn> => {
        try {
          return runInternalTool<TParams>({ toolExecutionParams, parentManager: this });
        } catch (e) {
          if (isAgentBuilderError(e)) {
            throw e;
          } else {
            throw createInternalError(e.message);
          }
        }
      },
      runAgent: (agentExecutionParams: ScopedRunnerRunAgentParams): Promise<RunAgentReturn> => {
        try {
          return runAgent({ agentExecutionParams, parentManager: this });
        } catch (e) {
          if (isAgentBuilderError(e)) {
            throw e;
          } else {
            throw createInternalError(e.message);
          }
        }
      },
    };
  };

  createChild(
    childContext: RunContext,
    depsOverrides?: Partial<CreateScopedRunnerDeps>
  ): RunnerManager {
    return new RunnerManager(
      depsOverrides ? { ...this.deps, ...depsOverrides } : this.deps,
      childContext
    );
  }
}

export const createScopedRunner = (deps: CreateScopedRunnerDeps): ScopedRunner => {
  const manager = new RunnerManager(deps, createEmptyRunContext());
  return manager.getRunner();
};

export const createRunner = (deps: CreateRunnerDeps): InternalRunner => {
  const { modelProviderFactory, ...runnerDeps } = deps;
  const { getExecutionService } = runnerDeps;

  const createScopedRunnerWithDeps = async ({
    request,
    owner,
    runAs,
    agentId,
    defaultModel,
    projectRouting,
    telemetryMetadata,
    maxContentLength,
    reasoningLevel,
    conversation,
    nextInput,
    promptState,
    abortSignal,
    executionMode,
    interactivity,
    parentExecutionId,
    conversationAccess = 'readWrite',
    workflowExecutionId,
    rootExecutionId,
  }: {
    request: KibanaRequest;
    owner?: UserIdAndName;
    runAs?: ExecutionRunAs;
    /** Agent id for this run; used to lazily resolve Deductive-only config. */
    agentId?: string;
    defaultModel?: ModelSource;
    projectRouting?: string;
    telemetryMetadata?: ConnectorTelemetryMetadata;
    maxContentLength?: number;
    reasoningLevel?: ChatCompletionReasoningEffort;
    conversation?: Conversation;
    nextInput?: ConverseInput;
    promptState?: PromptStorageState;
    abortSignal?: AbortSignal;
    executionMode: AgentExecutionMode;
    interactivity: InteractivityConfig;
    parentExecutionId?: string;
    conversationAccess?: ExecutionConversationAccess;
    /** Passed on to the sub-agents this run spawns, so their rounds join to the workflow run. */
    workflowExecutionId?: string;
    rootExecutionId?: string;
  }): Promise<ScopedRunner> => {
    const resultStore = createResultStore({ conversation });
    const skillsStore = createSkillsStore({ skills: [] });
    const skillLoads = createSkillLoadLog();

    let parentConversation: Conversation | undefined;

    if (isThread(conversation)) {
      const conversationClient = await runnerDeps.conversationService.getScopedClientAsUser({
        request,
        user: owner && { ...owner, isAdmin: false },
        runAs: runAs?.serviceAccountId,
      });

      try {
        parentConversation = await conversationClient.get(conversation.parent_conversation.id);
      } catch (error) {
        runnerDeps.logger.warn(
          `Could not read the parent of thread ${conversation.id}: ${error.message}`
        );
      }
    }

    const attachmentStateManager = createAttachmentStateManager(conversation?.attachments ?? [], {
      getTypeDefinition: runnerDeps.attachmentsService.getTypeDefinition,
      parentConversationAttachments: parentConversation?.attachments,
    });

    const stateManager = createConversationStateManager(conversation);
    const promptManager = createPromptManager({ state: promptState });
    const toolManager = createToolManager();

    const modelProvider = modelProviderFactory({
      request,
      defaultModel,
      telemetryMetadata,
      maxContentLength,
      reasoningLevel,
    });

    const subAgentExecutor = createSubAgentExecutor({
      request,
      getExecutionService,
      projectRouting,
      interactivity,
      workflowExecutionId,
    });

    const savedObjectsClient = runnerDeps.savedObjects.getScopedClient(request);
    const uiSettingsClient = runnerDeps.uiSettings.asScopedToClient(savedObjectsClient);
    const [
      experimentalEnabled,
      bashEnabled,
      apiDiscoveryEnabled,
      contextEngineEnabled,
      toolTimeoutEnabled,
      toolTimeoutSeconds,
    ] = await Promise.all([
      uiSettingsClient
        .get<boolean>(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID)
        .catch(() => false),
      uiSettingsClient.get<boolean>(AGENT_BUILDER_BASH_SUPPORT_SETTING_ID).catch(() => false),
      uiSettingsClient.get<boolean>(AGENT_BUILDER_API_DISCOVERY_SETTING_ID).catch(() => false),
      uiSettingsClient.get<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID).catch(() => false),
      uiSettingsClient
        .get<boolean>(AGENT_BUILDER_TOOL_TIMEOUT_ENABLED_SETTING_ID)
        .catch(() => false),
      uiSettingsClient.get<number>(AGENT_BUILDER_TOOL_TIMEOUT_SETTING_ID).catch(() => 0),
    ]);
    const toolTimeoutMs =
      toolTimeoutEnabled && toolTimeoutSeconds > 0 ? toolTimeoutSeconds * 1000 : undefined;
    // The memory setting is global, so it is a second settings read: skip it unless it can matter.
    const memoryToolsEnabled =
      experimentalEnabled && contextEngineEnabled
        ? await runnerDeps.uiSettings
            .globalAsScopedToClient(savedObjectsClient)
            .get<boolean>(CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID)
            .catch(() => false)
        : false;
    const experimentalFeatures: ExperimentalFeatures = {
      skills: true,
      memoryTools: memoryToolsEnabled,
      sml: experimentalEnabled,
      relevantSkills: experimentalEnabled,
      backgroundWake: experimentalEnabled,
      // forcefully disabled until the UI is implemented
      bash: bashEnabled,
      apiDiscovery: apiDiscoveryEnabled,
    };

    // External Deductive execution path: gated per-deployment by the LaunchDarkly feature
    // flag (self-managed / LD-unreachable stays off), configured per-deployment via Advanced
    // Settings (agentBuilder:deductive*). Resolved lazily ONLY for the Deductive agent so
    // ordinary agents and tool runs never read the flag/credentials or pay the cost.
    const deductive =
      agentId === DEDUCTIVE_AGENT_ID
        ? await getDeductiveConfig({
            request,
            uiSettings: runnerDeps.uiSettings,
            savedObjects: runnerDeps.savedObjects,
            registerEnabled: runnerDeps.deductiveRegister,
          })
        : undefined;

    const allDeps = {
      ...runnerDeps,
      modelProvider,
      request,
      owner,
      runAs,
      defaultModel,
      projectRouting,
      abortSignal,
      resultStore,
      skillsStore,
      skillLoads,
      attachmentStateManager,
      stateManager,
      promptManager,
      toolManager,
      executionMode,
      interactivity,
      parentExecutionId,
      parentConversation,
      conversationAccess,
      subAgentExecutor,
      workflowExecutionId,
      rootExecutionId,
      experimentalFeatures,
      ...(toolTimeoutMs !== undefined ? { toolTimeoutMs } : {}),
      ...(deductive ? { deductive } : {}),
    };
    return createScopedRunner(allDeps);
  };

  return {
    runTool: async (runToolParams) => {
      const { request, defaultConnectorId, promptState, abortSignal, approvals, ...otherParams } =
        runToolParams;
      const runner = await createScopedRunnerWithDeps({
        request,
        promptState,
        defaultModel: connectorModelSource(defaultConnectorId),
        abortSignal,
        // tools always executed in standalone context
        executionMode: AgentExecutionMode.standalone,
        interactivity: toToolRunInteractivity(approvals),
      });
      return runner.runTool(otherParams);
    },
    runInternalTool: async (runToolParams) => {
      const { request, defaultConnectorId, promptState, abortSignal, approvals, ...otherParams } =
        runToolParams;
      const runner = await createScopedRunnerWithDeps({
        request,
        promptState,
        defaultModel: connectorModelSource(defaultConnectorId),
        abortSignal,
        // tools always executed in standalone context
        executionMode: AgentExecutionMode.standalone,
        interactivity: toToolRunInteractivity(approvals),
      });
      return runner.runInternalTool(otherParams);
    },
    runAgent: async (params, { rootExecutionId } = {}) => {
      const {
        request,
        owner,
        runAs,
        defaultModel,
        projectRouting,
        telemetryMetadata,
        maxContentLength,
        reasoningLevel,
        abortSignal,
        executionMode = AgentExecutionMode.conversation,
        interactive,
        parentExecutionId,
        conversationAccess = 'readWrite',
        workflowExecutionId,
        ...otherParams
      } = params;
      const { agentId } = params;
      const { nextInput, conversation } = params.agentParams;
      const interactivity = normalizeInteractive(interactive, executionMode);
      const runner = await createScopedRunnerWithDeps({
        request,
        owner,
        runAs,
        agentId,
        defaultModel,
        projectRouting,
        telemetryMetadata,
        maxContentLength,
        reasoningLevel,
        conversation,
        nextInput,
        abortSignal,
        executionMode,
        interactivity,
        parentExecutionId,
        conversationAccess,
        workflowExecutionId,
        rootExecutionId,
        promptState: getAgentPromptStorageState({
          input: nextInput,
          conversation,
          allowResume: conversationAccess === 'readWrite',
        }),
      });
      return runner.runAgent(otherParams);
    },
  };
};
