/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type {
  AgentExecutionMode,
  AssistantResponse,
  ChatEvent,
  ChatTriggerMode,
  ConverseInput,
  AgentConfigurationOverrides,
  BrowserApiToolMetadata,
  ConversationAccessControl,
  ConversationRoundOrigin,
  ConversationOrigin,
  ConversationRoundAuthor,
  ConversationRoundAuthorDecoration,
  EventActor,
  ExecutionStatus,
  InteractivityConfig,
  InteractivityConfigInput,
  SerializedExecutionError,
  ExecutionAbortReason,
  UserIdAndName,
} from '@kbn/agent-builder-common';
import type { KibanaRequest } from '@kbn/core-http-server';
import type {
  ChatCompletionReasoningEffort,
  ConnectorTelemetryMetadata,
} from '@kbn/inference-common';

/**
 * Common execution parameters shared between conversation and standalone modes.
 */
export interface BaseExecutionParams {
  /** Id of the agent to execute. */
  agentId?: string;
  /** Id of the genAI connector to use. */
  connectorId?: string;
  /** Id of the inference feature the run uses - can't be used with connectorId */
  inferenceFeatureId?: string;
  /** The input for this execution. */
  nextInput: ConverseInput;
  /** Whether to use structured output mode. */
  structuredOutput?: boolean;
  /** Optional JSON schema for structured output. */
  outputSchema?: Record<string, unknown>;
  /** Runtime configuration overrides for this execution only. */
  configurationOverrides?: AgentConfigurationOverrides;
  /**
   * Id of the parent execution that spawned this execution. The execution runs as that
   * execution's owner, so it must name the running parent, never a value from user or model input.
   */
  parentExecutionId?: string;
  /**
   * Set on a background sub-agent: how its parent gets the result when it finishes. `always`
   * starts the parent conversation, `never` leaves the message for the parent's next run.
   */
  parentTriggerMode?: ChatTriggerMode;
  /**
   * Connector telemetry to attribute this execution's LLM calls to a specific feature
   * (sets `metadata.connectorTelemetry` on inference calls). When omitted, the default
   * Agent Builder telemetry is used.
   */
  telemetryMetadata?: ConnectorTelemetryMetadata;
  /**
   * Optional connector response content length override for buffered LLM calls.
   */
  maxContentLength?: number;
  /**
   * Optional reasoning level forwarded to the inference plugin.
   */
  reasoningLevel?: ChatCompletionReasoningEffort;
  projectRouting?: string;
  /**
   * Id of the workflow execution whose `ai.agent` step started this execution, inherited by the
   * sub-agents it spawns. Reported on round telemetry so a round joins to the workflow run, and
   * sent to EIS as the `interactionId` of every LLM call the main agent's execution makes (not a
   * sub-agent's). Set by the workflow step from its own context; no route accepts it.
   */
  workflowExecutionId?: string;
}

/**
 * External origin that initiated a conversation execution, for example a Slack thread.
 * Each attribute is persisted on its parent model: `external_conversation_id` on the
 * conversation, `type` on the round, and `author` on the round.
 */
export type ExecutionConversationOrigin = ConversationOrigin &
  ConversationRoundOrigin & {
    /** Author attribution for the round input. */
    author?: ConversationRoundAuthor;
  };

/**
 * Execution parameters for conversation mode — tied to a conversation with persistence.
 */

/** Whether a request resolved an existing conversation or created it. */
export type ConversationOperation = 'CREATE' | 'UPDATE';

export interface ConversationExecutionParams extends BaseExecutionParams {
  /** Id of the conversation to continue. */
  conversationId?: string;
  /** When false, the conversation will not be persisted. Defaults to true. */
  storeConversation?: boolean;
  /** Create conversation with specified ID if not found. */
  autoCreateConversationWithId?: boolean;
  /** Access mode to apply when creating a new conversation. Ignored for existing conversations. */
  accessControl?: Pick<ConversationAccessControl, 'access_mode'>;
  /** Read-only flag to apply when creating a new conversation. Ignored for existing conversations. */
  readOnly?: boolean;
  /** External origin that initiated this execution, used to resolve the conversation and attribute the round. */
  origin?: ExecutionConversationOrigin;
  /**
   * Display decoration for the user message this request writes. Honoured only when the request
   * principal is a service account, which has no display name on any backend; silently dropped
   * for interactive users. Never affects the actor's `id`, `username` or `type`.
   */
  author?: ConversationRoundAuthorDecoration;
  /** Actor of the user message this request writes, when it is not the request principal. */
  actor?: EventActor;
  /** The background sub-agent the message reports; consumed in the same write, refused once reported. */
  reportsBackgroundExecution?: string;
  /** Callback delivery configuration for this execution. */
  callback?: {
    /** URL to deliver the execution result to. */
    url: string;
  };
  /** Browser API tools to make available to the agent. */
  browserApiTools?: BrowserApiToolMetadata[];
  /**
   * Used to establish the parent linkage and add subagent-specific metadata
   * to the newly-created child conversation.
   */
  subagentCreation?: {
    parentConversationId: string;
    subagentName: string;
    subagentPurpose?: string;
  };
  /**
   * Whether the agent runs. `never` persists the user message and stops there, leaving every
   * other option here unused. Defaults to `always`.
   */
  triggerMode?: ChatTriggerMode;
}

/**
 * What the execution service stores on a conversation-mode record, and what a run reads back:
 * the caller's parameters plus the resolution the service already performed on the request node.
 * The service is its only producer — callers of {@link AgentExecutionService.executeAgent} pass
 * {@link ConversationExecutionParams}.
 */
export interface StoredConversationExecutionParams extends ConversationExecutionParams {
  /** The conversation the service resolved, created by the time the run starts. */
  conversationId: string;
  /** The round the service opened, so the run reuses the ids of the events written for it. */
  roundId: string;
  /** When the request node persisted the round's opening message, ISO 8601. */
  receivedAt: string;
  /**
   * How the conversation was resolved, so the run reports a creation this request made rather
   * than the update its own read sees.
   */
  conversationOperation: ConversationOperation;
}

/**
 * Execution parameters for standalone mode — single execution, not tied to a conversation.
 */
export type StandaloneExecutionParams = BaseExecutionParams;

/**
 * Union of all stored execution parameter types — the shape of a record's `agent_params`.
 */
export type AgentExecutionParams = StoredConversationExecutionParams | StandaloneExecutionParams;

/**
 * Common fields shared by all agent execution documents.
 */
export interface ExecutionRunAs {
  type: 'service_account';
  serviceAccountId: string;
}

interface BaseAgentExecution {
  /** Unique id of the execution. */
  executionId: string;
  /** Timestamp of the execution creation. */
  '@timestamp': string;
  /** Last time the executing node reported liveness. Updated periodically while the task runs. */
  lastHeartbeat?: string;
  /** Current status of the execution. */
  status: ExecutionStatus;
  /** Id of the agent being executed. */
  agentId: string;
  /** Id of the space the execution was performed in. */
  spaceId: string;
  /** The user the request that created this execution authenticated as. */
  owner?: UserIdAndName;
  /**
   * The service account the execution runs as, captured from the agent's binding at dispatch.
   * Absent when the execution runs with the caller's own credentials.
   */
  runAs?: ExecutionRunAs;
  /** Error details, present when status is 'failed'. */
  error?: SerializedExecutionError;
  /** Why the execution was aborted, present when status is 'aborted' and the origin recorded it. */
  abortReason?: ExecutionAbortReason;
  /** The response of the completed round. Absent until the execution completes. */
  response?: AssistantResponse;
  /** Caller-provided metadata. */
  metadata?: Record<string, string>;
  /** The ID of the parent execution that spawned this standalone execution. */
  parentExecutionId?: string;
  /**
   * Id of the top execution of the run tree, stamped at creation: its own id on a root, else the
   * root of the execution it was spawned by or reports. Read as its own id on documents created
   * before it was recorded.
   */
  rootExecutionId?: string;
  /**
   * Canonical interactivity config for this execution, snapshotted at creation.
   */
  interactivity?: InteractivityConfig;
}

/**
 * An agent execution in conversation mode — tied to a conversation with persistence.
 */
export interface ConversationAgentExecution extends BaseAgentExecution {
  executionMode: AgentExecutionMode.conversation;
  agentParams: StoredConversationExecutionParams;
}

/**
 * An agent execution in standalone mode — single execution, not tied to a conversation.
 */
export interface StandaloneAgentExecution extends BaseAgentExecution {
  executionMode: AgentExecutionMode.standalone;
  agentParams: StandaloneExecutionParams;
}

/**
 * The agent execution document persisted in the agent-executions index.
 * Discriminated union on `executionMode`.
 */
export type AgentExecution = ConversationAgentExecution | StandaloneAgentExecution;

/**
 * Result of executing an agent.
 */
export interface ExecuteAgentResult {
  /** The unique execution ID. */
  executionId: string;
  /** The conversation the run writes to, resolved before the run was dispatched. */
  conversationId?: string;
  /**
   * Observable of events for this execution.
   * - Local mode: the live agent event stream (multicasted).
   * - TM mode: polls the data stream (equivalent to followExecution).
   */
  events$: Observable<ChatEvent>;
}

/**
 * Result of a request that may not have run the agent. The execution id is absent when
 * `trigger_mode: 'never'` persisted the user message instead of starting a run, so there is
 * nothing to address; a caller that always needs one runs the agent through
 * {@link AgentExecutionService.executeAgent}.
 */
export type MaybeExecuteAgentResult = Pick<ExecuteAgentResult, 'events$' | 'conversationId'> &
  Partial<Pick<ExecuteAgentResult, 'executionId'>>;

/**
 * Base parameters for {@link AgentExecutionService.executeAgent}.
 */
interface ExecuteAgentBaseParams {
  /** The request that initiated the execution (used to carry the API key for TM scheduling). */
  request: KibanaRequest;
  /** Optional abort signal. When aborted, the execution will be cancelled. */
  abortSignal?: AbortSignal;
  /** Optional execution ID. When provided, it will be used instead of generating a new one. Must be unique. */
  executionId?: string;
  /** Arbitrary key-value metadata stored with the execution, searchable via findExecutions. */
  metadata?: Record<string, string>;
  /**
   * Controls whether execution runs on a Task Manager node.
   * - `true`: schedule on TM.
   * - `false`: run locally.
   * - `undefined` (default): auto-decide based on context.
   */
  useTaskManager?: boolean;
  /**
   * When the execution runs on Task Manager, asks background nodes to claim its task right away
   * instead of on their next poll. Meant for executions a user is actively waiting on, as each
   * request triggers an extra claim cycle. Best effort, and ignored for local executions.
   */
  requestImmediateClaim?: boolean;
  /**
   * Interactivity configuration for this execution.
   */
  interactive?: InteractivityConfigInput;
}

export interface ExecuteConversationAgentParams extends ExecuteAgentBaseParams {
  mode: AgentExecutionMode.conversation;
  params: ConversationExecutionParams;
}

export interface ExecuteStandaloneAgentParams extends ExecuteAgentBaseParams {
  mode: AgentExecutionMode.standalone;
  params: StandaloneExecutionParams;
}

export type ExecuteAgentParams = ExecuteConversationAgentParams | ExecuteStandaloneAgentParams;

/**
 * Options for {@link AgentExecutionService.followExecution}.
 */
export interface FollowExecutionOptions {
  /** Number of events to skip from the start of the execution. */
  since?: number;
}

/**
 * Filter criteria for {@link AgentExecutionService.findExecutions}.
 * All specified fields are ANDed together.
 */
export interface FindExecutionsFilter {
  /** Match executions whose metadata contains all specified key-value pairs. */
  metadata?: Record<string, string>;
  /** Match executions with one of these statuses. */
  status?: ExecutionStatus[];
}

/**
 * Options for {@link AgentExecutionService.findExecutions}.
 */
export interface FindExecutionsOptions {
  /** Space to scope results to. Defaults to current space from request if omitted. */
  spaceId?: string;
  /** Filter criteria. All specified fields are ANDed together. */
  filter?: FindExecutionsFilter;
  /** Maximum number of results to return. Defaults to 10. */
  size?: number;
  /**
   * Sort field and order. Defaults to `{ field: '@timestamp', order: 'desc' }`.
   * Note: field is an explicit union rather than derived from AgentExecutionProperties to avoid
   * circular dependencies and to prevent exposing snake_case ES field names to consumers.
   */
  sort?: { field: '@timestamp' | 'status'; order: 'asc' | 'desc' };
}

/**
 * The agent execution service - entry point for deferred agent execution.
 * Replaces the direct call to ChatService.converse in the request flow.
 */
export interface AbortExecutionOptions {
  /** Where the abort comes from; defaults to `{ source: 'api' }`. */
  reason?: ExecutionAbortReason;
  /**
   * Wait for the executing node to record the interruption (the terminal timeline event) before
   * resolving, bounded by a timeout. Defaults to true.
   */
  waitForTerminal?: boolean;
}

export interface AbortExecutionResult {
  /** False when the execution was unknown or already terminal (nothing was aborted). */
  acknowledged: boolean;
  /**
   * True when the interruption is recorded on the conversation. False when the abort was not
   * awaited, the execution had not started yet (nothing to record), or the wait timed out.
   */
  terminalPersisted: boolean;
}

export interface AgentExecutionService {
  /**
   * Execute an agent, either locally or on a Task Manager node.
   * Creates an execution document and returns the execution ID along with an events observable.
   */
  executeAgent(params: ExecuteAgentParams): Promise<ExecuteAgentResult>;
  /**
   * Persists the request's user message, then runs the agent unless its trigger mode said not to.
   * The chat API's entry point; a caller that always runs the agent calls `executeAgent`.
   */
  maybeExecuteAgent(params: ExecuteAgentParams): Promise<MaybeExecuteAgentResult>;

  /**
   * Refuses a caller who could not start a run of `agentId` themselves: no `use` access to the
   * agent, or no invoke privilege when it is bound to a service account. The check `executeAgent`
   * runs before any write, for callers that join a run instead of starting one.
   */
  assertCanRunAgent(params: { request: KibanaRequest; agentId: string }): Promise<void>;

  /** Include a snapshot of the events stored so far, without waiting for the execution to finish. */
  getExecution(
    executionId: string,
    options: { includeEvents: true }
  ): Promise<(AgentExecution & { events: ChatEvent[] }) | undefined>;
  /** Retrieve an execution by ID. Events are omitted by default. */
  getExecution(
    executionId: string,
    options?: { includeEvents?: boolean }
  ): Promise<AgentExecution | undefined>;

  /**
   * Abort an ongoing execution.
   * Sets the execution status to 'aborted', which the executing node detects via polling and then
   * winds down, recording the interruption on the conversation. By default the call waits (bounded)
   * for that record to land, so a caller that re-reads the conversation afterwards sees the aborted
   * execution rather than a dangling message; `waitForTerminal: false` returns right after the
   * status flip. `reason` records where the abort came from; it defaults to the abort API.
   */
  abortExecution(
    executionId: string,
    options?: AbortExecutionOptions
  ): Promise<AbortExecutionResult>;

  /**
   * Follow an execution by polling for events.
   * Returns an observable that emits events as they are stored.
   * The observable completes when the execution reaches a terminal status.
   */
  followExecution(executionId: string, options?: FollowExecutionOptions): Observable<ChatEvent>;

  /**
   * Find executions matching the given filters. Defaults to current space unless spaceId is explicitly provided.
   * Callers that override spaceId are responsible for their own authorization.
   * Returned executions carry no events. `response` is only set for executions stored in batches.
   */
  findExecutions(
    request: KibanaRequest,
    options?: FindExecutionsOptions
  ): Promise<AgentExecution[]>;
}
