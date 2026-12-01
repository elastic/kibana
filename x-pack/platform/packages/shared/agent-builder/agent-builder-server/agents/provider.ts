/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type { Logger } from '@kbn/logging';
import type {
  ChatTriggerMode,
  Conversation,
  ConversationRound,
  ConversationRoundAuthor,
  ConverseInput,
  ChatAgentEvent,
  AgentConfigurationOverrides,
  AgentExecutionMode,
  AutoApprovedApi,
  ChatEvent,
  EventActor,
  ConversationWriteSource,
  ExecutionStatus,
  InteractivityConfig,
  SerializedExecutionError,
  UserIdAndName,
} from '@kbn/agent-builder-common';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import type { HttpSelfService, KibanaRequest } from '@kbn/core-http-server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { BrowserApiToolMetadata } from '@kbn/agent-builder-common';
import type {
  ModelProvider,
  ModelSource,
  ScopedRunner,
  ToolProvider,
  WritableToolResultStore,
  WritableSkillsStore,
  AttachmentsService,
  PromptManager,
  ConversationStateManager,
  SkillsService,
  PluginsService,
  ConnectorSkillsService,
  ContextEngineService,
  RenderersService,
  ConversationEventTypesService,
  ToolManager,
  IFilesystemService,
  IBashService,
  ConversationTemplatesService,
} from '../runner';
import type { AttachmentStateManager } from '../attachments';
import type { ExecutionConversationOrigin } from '../execution/types';
import type { AgentBuilderHooks } from '../hooks/types';
import type { ToolRegistry } from '../tools';
import type { AgentBuilderAnalytics, AgentBuilderTracking } from '../telemetry';
import type { AiIndexResolver } from './ai_index_resolver';
import type { AgentRegistry } from './registry';

/**
 * Read/write conversation store contract exposed to agent handlers.
 */
export interface ConversationClient {
  /** True if a conversation with the given id exists in the current scope. */
  exists(conversationId: string): Promise<boolean>;
  /** The conversation with the document version the steer drain compares `peekVersion` against. */
  getWithVersion(
    conversationId: string
  ): Promise<{ conversation: Conversation; seqNo: number; primaryTerm: number }>;
  /** The document version alone, for a cheap change probe. */
  peekVersion(conversationId: string): Promise<{ seqNo: number; primaryTerm: number }>;
  /** The user the client acts as; the run owner when the client runs an execution. */
  getUser(): UserIdAndName;
  /**
   * Validates, serializes, and merges `updates` into the conversation metadata. Recorded as a
   * `metadata_updated` activity event attributed via `options.activity` (default: current user).
   */
  patchMetadata(
    conversationId: string,
    updates: Record<string, unknown>,
    options: {
      source: ConversationWriteSource;
      activity?: { actor?: EventActor; execution_id?: string };
    }
  ): Promise<{ changedFields: string[] }>;
}

export type AgentHandlerFn = (
  params: AgentHandlerParams,
  context: AgentHandlerContext
) => Promise<AgentHandlerReturn>;

export interface AgentHandlerParams {
  /** The params that the agent execution API was called with */
  agentParams: AgentParams;
  /** ID of this run */
  runId: string;
  /** optional signal to abort the execution of the agent */
  abortSignal?: AbortSignal;
}

export interface AgentHandlerReturn {
  /** The plain result of the agent */
  result: AgentResponse;
}

/**
 * Result shape returned by every sub-agent execution method.
 */
export interface SubAgentExecutionResult {
  executionId: string;
  events$: Observable<ChatEvent>;
}

/** Options of a sub-agent run as its own task, outliving the run that spawned it. */
export interface SubAgentBackgroundOptions {
  /** How the parent gets the result; unset, the result waits for the parent's next run. */
  parentTriggerMode?: ChatTriggerMode;
}

/** Parameters for a one-shot standalone sub-agent execution. */
export interface ExecuteSubAgentParams {
  agentId: string;
  parentExecutionId: string;
  prompt: string;
  /** Set to run the sub-agent in the background. */
  background?: SubAgentBackgroundOptions;
  /** Model source the sub-agent runs on; undefined to let its own configuration decide. */
  modelSource?: ModelSource;
  autoApprovedApis?: AutoApprovedApi[];
  abortSignal?: AbortSignal;
}

/** Parameters for creating a new persistent sub-agent (fresh child conversation). */
export interface CreateSubAgentParams {
  agentId: string;
  parentConversationId: string;
  parentExecutionId: string;
  /** Set to run the sub-agent in the background. */
  background?: SubAgentBackgroundOptions;
  subagentName: string;
  subagentPurpose?: string;
  /** Pre-allocated id for the child conversation (assigned by the caller). */
  conversationId: string;
  prompt: string;
  /** Model source the sub-agent runs on; undefined to let its own configuration decide. */
  modelSource?: ModelSource;
  autoApprovedApis?: AutoApprovedApi[];
  abortSignal?: AbortSignal;
}

/** Parameters for sending a message to an existing persistent sub-agent. */
export interface SendToSubAgentParams {
  agentId: string;
  parentExecutionId: string;
  /** Existing child conversation id */
  conversationId: string;
  prompt: string;
  background?: SubAgentBackgroundOptions;
  /** Model source the sub-agent runs on; undefined to let its own configuration decide. */
  modelSource?: ModelSource;
  abortSignal?: AbortSignal;
}

/**
 * Pre-scoped executor for spawning sub-agent executions.
 */
export interface SubAgentExecutor {
  /** Execute a one-shot standalone sub-agent. */
  executeSubAgent(params: ExecuteSubAgentParams): Promise<SubAgentExecutionResult>;

  /** Create a new persistent sub-agent backed by a fresh child conversation. */
  createSubAgent(params: CreateSubAgentParams): Promise<SubAgentExecutionResult>;

  /** Send a message to an existing persistent sub-agent (new round in its conversation). */
  sendToSubAgent(params: SendToSubAgentParams): Promise<SubAgentExecutionResult>;

  /** Retrieve a sub-agent execution by ID. Returns undefined if not found. */
  getExecution(executionId: string): Promise<SubAgentExecution | undefined>;
}

export interface SubAgentExecution {
  executionId: string;
  status: ExecutionStatus;
  error?: SerializedExecutionError;
  events: ChatEvent[];
}

/**
 * Experimental features configuration for agent builder.
 */
export interface ExperimentalFeatures {
  /** Whether the skills feature is enabled */
  skills: boolean;
  /** Whether AI index instructions are enabled by the Context Engine setting */
  aiIndices: boolean;
  /**
   * Whether memory tools such as `recall` may be offered. Three settings must be on:
   * - `agentBuilder:experimentalFeatures`, set per space;
   * - `contextEngine:enabled`, set per space, which turns Context Engine on in that space;
   * - `contextEngine:memoryEnabled`, set once for all spaces, which turns on Context Engine's
   *   memory features.
   */
  memoryTools: boolean;
  /** Whether SML is available, which follows the Agent Builder experimental setting */
  sml: boolean;
  /** Whether context-aware skill filtering is enabled */
  relevantSkills: boolean;
  /** Whether a finished background sub-agent wakes its parent; follows the Agent Builder experimental setting */
  backgroundWake: boolean;
  /** Whether the bash tool (and the just-bash runtime) is enabled */
  bash: boolean;
  /** Whether the `discover_apis` tool is enabled. */
  apiDiscovery: boolean;
  /**
   * Whether dynamically loaded tools (skill and attachment-bound tools) are exposed through the
   * `execute_dynamic_tool` meta-tool instead of being added to the native tool list.
   */
  dynamicTools: boolean;
}

/**
 * Kind of environment the Kibana instance runs in.
 * - `serverless`: Elastic Cloud Serverless
 * - `ech`: Elastic Cloud Hosted
 * - `ece`: Elastic Cloud Enterprise
 * - `self_managed`: on-prem / self-managed
 */
export type DeploymentEnvironment = 'serverless' | 'ech' | 'ece' | 'self_managed';

/**
 * Information about the deployment the agent runs in, surfaced to the agent in its system prompt.
 */
export interface DeploymentContext {
  environment: DeploymentEnvironment;
  /** Stack version. Not set on serverless. */
  version?: string;
  /** Whether Kibana is configured to run without access to the public internet. */
  airgapped: boolean;
  /** Serverless project details. Only set on serverless. */
  serverless?: {
    /** Project type, e.g. `observability` or `search`. */
    projectType: string;
    /** Product tier, for project types that have tiers, e.g. `complete`. */
    productTier?: string;
  };
  /** Solution view of the active space, e.g. `oblt` or `classic`. Not set on serverless. */
  solution?: string;
  /** License of the deployment. Not set on serverless. */
  license?: {
    type?: string;
    status?: string;
  };
}

/**
 * How a run relates to its conversation:
 * - `readWrite`: the run persists what belongs to its conversation (round, metadata, workspace,
 *   child conversations).
 * - `readOnly`: the run loaded an existing conversation as context and stores nothing to it
 *   (ephemeral run). Unrelated to the presentational `read_only` conversation flag.
 * - `none`: the run stores nothing and its conversation, if any, is a placeholder that is never
 *   persisted (one-shot run).
 *
 * Unrelated to conversation access control: the caller's permissions are checked separately.
 */
export type ExecutionConversationAccess = 'readWrite' | 'readOnly' | 'none';

export interface AgentHandlerContext {
  /**
   * The request that was provided when initiating that tool execution.
   * Can be used to create scoped services not directly exposed by this context.
   */
  request: KibanaRequest;
  /**
   * Id of the space associated with the request
   */
  spaceId: string;
  /**
   * Service account the execution runs as; see `GetAgentOptions.runAs`.
   */
  runAs?: string;
  /**
   * Information about the deployment (environment, version, license...) the agent runs in.
   */
  deployment: DeploymentContext;
  /**
   * The model source this execution runs on: an explicit connector or an inference feature.
   * Undefined when the model comes from the Agent Builder default.
   */
  defaultModel?: ModelSource;
  /**
   * A cluster client scoped to the current user.
   * Can be used to access ES on behalf of either the current user or the system user.
   */
  esClient: IScopedClusterClient;
  /**
   * Client for calling Kibana's own HTTP APIs on behalf of the current user.
   */
  selfClient: HttpSelfService;
  /**
   * Saved objects client scoped to the current user.
   */
  savedObjectsClient: SavedObjectsClientContract;
  /**
   * Inference model provider scoped to the current user.
   * Can be used to access the inference APIs or chatModel.
   */
  modelProvider: ModelProvider;
  /**
   * Tool provider that can be used to list or execute tools.
   */
  toolProvider: ToolProvider;
  /**
   * Tool registry for accessing internal tool definitions.
   * Used for features like tool-specific result summarization.
   */
  toolRegistry: ToolRegistry;
  /**
   * AgentBuilder runner scoped to the current execution.
   */
  runner: ScopedRunner;
  /**
   * Attachment service to interact with attachments.
   */
  attachments: AttachmentsService;
  /**
   * Renderers service, giving read access to the renderer types registered in
   * agent builder (used to advertise them to the agent in the prompt).
   * Optional: absent when the context is constructed outside agentBuilder's
   * runner (treated as no renderers).
   */
  renderers?: RenderersService;
  /**
   * Conversation event types service, giving read access to the custom conversation
   * event types registered in agent builder (used to format stored events for the LLM).
   * Optional: absent when the context is constructed outside agentBuilder's runner
   * (custom events are then omitted from the agent context).
   */
  conversationEvents?: ConversationEventTypesService;
  /**
   * Skills service to interact with skills.
   */
  skills: SkillsService;
  /**
   * Conversation template service, to interact with conversation templates.
   */
  conversationTemplates: ConversationTemplatesService;
  /**
   * Plugins service to resolve plugin-contributed skill IDs during execution.
   */
  plugins: PluginsService;
  /**
   * Resolves the skills contributed by the types of an agent's connectors.
   */
  connectorSkills: ConnectorSkillsService;
  /**
   * Context Engine operations for this run, performed as the current user.
   */
  contextEngine: ContextEngineService;
  /**
   * Tool manager to manage active tools for the agent.
   */
  toolManager: ToolManager;
  /**
   * Result store to access and add tool results during execution.
   */
  resultStore: WritableToolResultStore;
  /**
   * Skills store to populate with filtered skills during execution.
   * Backs the skills volume in the virtual filesystem.
   */
  skillsStore: WritableSkillsStore;
  /**
   * Attachment state manager to manage conversation attachments during execution.
   */
  attachmentStateManager: AttachmentStateManager;
  /**
   * Used to manage interruptions.
   */
  promptManager: PromptManager;
  /**
   * Used to access and store state during interrupted executions.
   */
  stateManager: ConversationStateManager;
  /**
   * Event emitter that can be used to emits custom events
   */
  events: AgentEventEmitter;
  /**
   * Logger scoped to this execution
   */
  logger: Logger;
  /**
   * Hooks service for agent lifecycle interception.
   */
  hooks: AgentBuilderHooks;
  /**
   * Unified virtual filesystem service.
   */
  filesystemService: IFilesystemService;
  /**
   * Bash runtime service. Present only when `experimentalFeatures.bash` is on.
   */
  bashService?: IBashService;
  /**
   * Experimental features configuration for this agent execution.
   * Determined by the UI setting at the start of execution.
   */
  experimentalFeatures: ExperimentalFeatures;
  /**
   * The execution mode for this agent run — `conversation` for
   * conversation-backed executions, `standalone` for one-shot runs with no
   * conversation persistence.
   */
  executionMode: AgentExecutionMode;
  /**
   * Interactivity config for this run (controls thinks such as HITL support)
   */
  interactivity: InteractivityConfig;
  /**
   * Id of the parent execution that spawned this one, when applicable.
   */
  parentExecutionId?: string;
  /**
   * How this run relates to its conversation, see {@link ExecutionConversationAccess}.
   */
  conversationAccess: ExecutionConversationAccess;
  /**
   * Sub-agent executor for spawning child agent executions.
   */
  subAgentExecutor: SubAgentExecutor;
  /**
   * Agent registry scoped to the current user
   */
  agentRegistry: AgentRegistry;
  /**
   * Conversation store client scoped to the current user. Prefer this over
   * issuing raw ES queries against the conversation index.
   */
  conversationClient: ConversationClient;
  /**
   * Resolved runtime configuration for the external Deductive execution path.
   * Populated from Advanced Settings (agentBuilder:deductive*) when the
   * per-deployment feature flag is enabled; empty when the path is inactive.
   */
  deductive?: DeductiveRuntimeConfig;
  /**
   * Optional analytics surface for emitting agent-runtime events such as
   * SkillInvoked. Provided by the plugin when telemetry is wired.
   */
  analyticsService?: AgentBuilderAnalytics;
  /**
   * Optional tracking surface for emitting agent-runtime counters such as
   * skill-invocation counts. Provided by the plugin when telemetry is wired.
   */
  trackingService?: AgentBuilderTracking;
  /**
   * Resolves AI index details. Absent when no resolver is registered, in which case
   * non-default AI indices are omitted from the prompt.
   */
  aiIndexResolver?: AiIndexResolver;
}

/**
 * Event handler function to listen to run events during execution of tools, agents or other agentBuilder primitives.
 */
export interface DeductiveRuntimeConfig {
  enabled: boolean;
  endpoint: string;
  apiKey: string | undefined;
}

export type AgentEventEmitterFn = (event: ChatAgentEvent) => void;

export interface AgentEventEmitter {
  emit: AgentEventEmitterFn;
}

// conversational

export interface AgentParams {
  /**
   * Current conversation
   */
  conversation?: Conversation;
  /**
   * Pre-minted id for the round the agent is about to run.
   */
  roundId?: string;
  /**
   * The input triggering this round.
   */
  nextInput: ConverseInput;
  /**
   * External origin that initiated this execution, when it originated outside Kibana.
   */
  origin?: ExecutionConversationOrigin;
  /**
   * Resolved author for the round input (external system author, or the Kibana user for
   * public conversations). Stamped onto the completed round.
   */
  author?: ConversationRoundAuthor;
  /** The actor that posted the input, when it is an agent (a sub-agent's report) rather than the requesting user. */
  actor?: EventActor;
  browserApiTools?: BrowserApiToolMetadata[];
  /**
   * Whether to use structured output mode. When true, the agent will return structured data instead of plain text.
   */
  structuredOutput?: boolean;
  /**
   * Optional JSON schema for structured output. Only used when structuredOutput is true.
   * If not provided, uses a default schema.
   */
  outputSchema?: Record<string, unknown>;
  /**
   * Optional runtime configuration overrides.
   * These override the stored agent configuration for this execution only.
   */
  configurationOverrides?: AgentConfigurationOverrides;
  /**
   * The execution ID for this run. Used for sub-agent parent tracking.
   */
  executionId?: string;
}

export interface AgentResponse {
  /**
   * The full round of conversation, can be used for persistence for example.
   */
  round: ConversationRound;
}
