/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import type { UserIdAndName, UserPrincipalType } from '../base/users';
import type { ToolDefinitionWithSchema, ToolOrigin, ToolType } from '../tools/definition';
import type { ToolResult } from '../tools/tool_result';
import type { ExecutionStatus, SerializedExecutionError } from '../agents/execution_status';
import type {
  Attachment,
  VersionedAttachment,
  AttachmentInput,
  AttachmentVersionRef,
} from '../attachments';
import type {
  PromptRequest,
  PromptResponse,
  PromptStorageState,
  AskUserQuestionItem,
  AskUserQuestionAnswer,
} from '../agents/prompts';
import type { RuntimeAgentConfigurationOverrides } from '../agents/definition';
import type { ConversationAccessControl } from './access_control';
import type { RoundState } from './round_state';
import type {
  ActiveExecution,
  ConversationEvent,
  EventActor,
  UserMessageEvent,
} from './timeline_events';
import type { ExecutionInterruption } from './events';
import type { MetadataFieldValue } from '../templates';

/**
 * Represents the input that initiated a conversation round.
 */
export const MODEL_CONTEXT_MAX_LENGTH = 100_000;
export const WORKFLOW_CONTEXT_MAX_NAMESPACES = 16;
export const WORKFLOW_CONTEXT_NAMESPACE_MAX_LENGTH = 256;
export const WORKFLOW_CONTEXT_MAX_BYTES = 64 * 1024;
export const WORKFLOW_CONTEXT_MAX_DEPTH = 8;

export interface WorkflowContextEnvelope {
  /** Schema version owned by the namespace producer and consumer. */
  version: number;
  /** Opaque JSON interpreted only by workflows that understand the namespace. */
  data: JsonObject;
}

/** Immutable round-local contexts passed from pre-execution to post-execution workflows. */
export type WorkflowContext = Record<string, WorkflowContextEnvelope>;

export interface RoundInput {
  /**
   * A text message from the user.
   */
  message: string;
  /**
   * Optional attachments to provide to the agent.
   * @deprecated Use attachment_refs with conversation-level attachments instead
   */
  attachments?: Attachment[];
  /**
   * @deprecated Written before attachment events became the source of truth; read-only, rendered
   * by the legacy path only.
   */
  attachment_refs?: AttachmentVersionRef[];
  /**
   * @deprecated Written before attachment events became the source of truth; read-only, rendered
   * by the legacy path only.
   */
  attachment_context?: string;
}

/**
 * Represents the input used to interact with an agent (new round, resume round)
 */
export interface ConverseInput {
  /**
   * A text message from the user.
   */
  message?: string;
  /**
   * Optional attachments to provide to the agent.
   * Use `origin` without `data` for by-reference types that implement `resolve`.
   * @deprecated Use conversation-level attachments instead
   */
  attachments?: AttachmentInput[];
  /**
   * Response from the user to prompt requests.
   */
  prompts?: Record<string, PromptResponse>;
}

/**
 * Represents the final answer from the agent in a conversation round.
 */
export interface AssistantResponse {
  /**
   * The text message from the assistant.
   */
  message: string;
  structured_output?: object;
}

export enum ConversationRoundStepType {
  toolCall = 'tool_call',
  reasoning = 'reasoning',
  modelReasoning = 'model_reasoning',
  compaction = 'compaction',
  backgroundAgentComplete = 'background_agent_complete',
  askUserQuestion = 'ask_user_question',
  relevantSkills = 'relevant_skills',
  preExecutionWorkflow = 'pre_execution_workflow',
  subagentRosterUpdated = 'subagent_roster_updated',
  substitution = 'substitution',
  injectedContext = 'injected_context',
  deliveredMessage = 'delivered_message',
  interimAnswer = 'interim_answer',
}

// tool call step

export type ConversationRoundStepMixin<TType extends ConversationRoundStepType, TData> = TData & {
  type: TType;
};

/**
 * Tool call progress which were emitted during the tool execution
 */
export interface ToolCallProgress {
  /**
   * The full text message
   */
  message: string;
  /**
   * Optional structured metadata attached to this progress event.
   */
  metadata?: Record<string, string>;
}

/**
 * How the model reached a tool.
 */
export enum ToolCallInvocation {
  /** Bound to the model as a native tool. */
  native = 'native',
  /** Reached through the `execute_dynamic_tool` meta-tool. */
  dynamic = 'dynamic',
}

/**
 * Represents a tool call with the corresponding result.
 */
export interface ToolCallWithResult {
  /**
   * Id of the tool call, as returned by the LLM
   */
  tool_call_id: string;
  /**
   * Identifier of the tool.
   */
  tool_id: string;
  /**
   * Arguments the tool was called with.
   */
  params: Record<string, any>;
  /**
   * List of progress message which were send during that tool call
   */
  progression?: ToolCallProgress[];
  /**
   * Result of the tool
   */
  results: ToolResult[];
  /**
   * Optional group ID shared by tool calls that were executed in parallel from the same LLM response
   */
  tool_call_group_id?: string;
  tool_origin?: ToolOrigin;
  tool_type?: ToolType;
  /**
   * Set when the run was interrupted while this call was in flight: `results` then carries no
   * outcome (usually `[]`). An empty `results` without this flag is a real empty return.
   */
  interrupted?: true;
  /**
   * How the model reached the tool; absent means `native` (steps persisted before this field
   * existed have none). For `dynamic`, `tool_id` and `params` are the inner tool's; the
   * `execute_dynamic_tool` wrapper is restored when the call is rendered back to the model or
   * re-run on resume. Use `isDynamicToolCall` rather than comparing the value.
   */
  invocation?: ToolCallInvocation;
  /**
   * Short description, provided by the model, of what the agent is doing with this call.
   */
  intent?: string;
}

export type ToolCallStep = ConversationRoundStepMixin<
  ConversationRoundStepType.toolCall,
  ToolCallWithResult
>;

export const createToolCallStep = (toolCallWithResult: ToolCallWithResult): ToolCallStep => {
  return {
    type: ConversationRoundStepType.toolCall,
    ...toolCallWithResult,
  };
};

export const isToolCallStep = (step: ConversationRoundStep): step is ToolCallStep => {
  return step.type === ConversationRoundStepType.toolCall;
};

/** True when the call went through the `execute_dynamic_tool` meta-tool. */
export const isDynamicToolCall = (call: Pick<ToolCallWithResult, 'invocation'>): boolean => {
  return call.invocation === ToolCallInvocation.dynamic;
};

export const createReasoningStep = (reasoningStepWithResult: ReasoningStepData): ReasoningStep => {
  return {
    type: ConversationRoundStepType.reasoning,
    ...reasoningStepWithResult,
  };
};

export interface ReasoningStepData {
  /** plain text reasoning content */
  reasoning: string;
  /** if true, will not be displayed in the thinking panel, only used as "current thinking" **/
  transient?: boolean;
  /**
   * when reasoning is bound to a tool call, the corresponding tool call ID
   * @deprecated No longer produced; kept for conversations stored before tool call intent.
   */
  tool_call_id?: string;
  /** when reasoning is bound to a tool call group, the corresponding tool call group ID */
  tool_call_group_id?: string;
}

export type ReasoningStep = ConversationRoundStepMixin<
  ConversationRoundStepType.reasoning,
  ReasoningStepData
>;

export const isReasoningStep = (step: ConversationRoundStep): step is ReasoningStep => {
  return step.type === ConversationRoundStepType.reasoning;
};

/**
 * Reasoning text emitted by the model provider for one LLM call.
 */
export interface ModelReasoningStepData {
  /** plain text reasoning content, as returned by the provider */
  reasoning: string;
  /** when the LLM call produced tool calls, the corresponding tool call group ID */
  tool_call_group_id?: string;
}

export type ModelReasoningStep = ConversationRoundStepMixin<
  ConversationRoundStepType.modelReasoning,
  ModelReasoningStepData
>;

export const createModelReasoningStep = (data: ModelReasoningStepData): ModelReasoningStep => ({
  type: ConversationRoundStepType.modelReasoning,
  ...data,
});

export const isModelReasoningStep = (step: ConversationRoundStep): step is ModelReasoningStep => {
  return step.type === ConversationRoundStepType.modelReasoning;
};

/**
 * Defines all possible types for round steps.
 */
// compaction step

export interface CompactionStepData {
  /** Number of cycles folded into the summary by this compaction */
  summarized_cycle_count: number;
  /** Estimated token count of the conversation before compaction */
  token_count_before: number;
  /** Estimated token count of the conversation after compaction */
  token_count_after: number;
}

export type CompactionStep = ConversationRoundStepMixin<
  ConversationRoundStepType.compaction,
  CompactionStepData
>;

export const isCompactionStep = (step: ConversationRoundStep): step is CompactionStep => {
  return step.type === ConversationRoundStepType.compaction;
};

// substitution step

/**
 * A tool call of a given round. Tool call ids are provider-generated and may repeat across rounds,
 * so a durable reference to one carries its round.
 */
export interface ToolCallRef {
  round_id: string;
  tool_call_id: string;
}

export interface SubstitutionStepData {
  /** Tool calls whose results are rendered as file references from now on. */
  substituted_tool_calls: ToolCallRef[];
  trigger: 'round_start' | 'intra_round';
  /** Stored result size above which a tool call was substituted. */
  threshold_tokens: number;
}

export type SubstitutionStep = ConversationRoundStepMixin<
  ConversationRoundStepType.substitution,
  SubstitutionStepData
>;

export const createSubstitutionStep = (data: SubstitutionStepData): SubstitutionStep => ({
  type: ConversationRoundStepType.substitution,
  ...data,
});

export const isSubstitutionStep = (step: ConversationRoundStep): step is SubstitutionStep => {
  return step.type === ConversationRoundStepType.substitution;
};

/**
 * A note a cycle hook put in front of the model. Rendered as a user-role notice at its position.
 */
export interface InjectedContextStepData {
  /** Registration id of the hook that appended the step. Set by the runtime, never by the hook. */
  hook_id: string;
  /** What the model reads. */
  text: string;
  /** For the UI and analytics; never rendered to the model. */
  data?: JsonObject;
}

export type InjectedContextStep = ConversationRoundStepMixin<
  ConversationRoundStepType.injectedContext,
  InjectedContextStepData
>;

export const createInjectedContextStep = (data: InjectedContextStepData): InjectedContextStep => ({
  type: ConversationRoundStepType.injectedContext,
  ...data,
});

export const isInjectedContextStep = (step: ConversationRoundStep): step is InjectedContextStep => {
  return step.type === ConversationRoundStepType.injectedContext;
};

/** Registration id of the skill pre-selection cycle hook; its `injected_context` steps carry it. */
export const relevantSkillsHookId = 'relevant-skills';

/** A delivered steer. The text is embedded so renderers need no event lookup. */
export interface DeliveredMessageStepData {
  /** The stamped `user_message` event. */
  event_id: string;
  author: EventActor;
  /** True when the author is the run owner, whose credentials the run uses. */
  is_run_owner: boolean;
  message: string;
  /** When the run picked the message up (ISO). */
  delivered_at: string;
  /** The cycle at whose check the message was picked up. */
  cycle: number;
  /** The tool call group that preceded the pickup, for placement. */
  tool_call_group_id?: string;
  /** Delivered after the preceding `interim_answer` step. */
  after_answer?: boolean;
}

export type DeliveredMessageStep = ConversationRoundStepMixin<
  ConversationRoundStepType.deliveredMessage,
  DeliveredMessageStepData
>;

export const createDeliveredMessageStep = (
  data: DeliveredMessageStepData
): DeliveredMessageStep => ({
  type: ConversationRoundStepType.deliveredMessage,
  ...data,
});

export const isDeliveredMessageStep = (
  step: ConversationRoundStep
): step is DeliveredMessageStep => {
  return step.type === ConversationRoundStepType.deliveredMessage;
};

/** Preserves an answer shown before a steer continued the round; the response is the last answer. */
export interface InterimAnswerStepData {
  message: string;
}

export type InterimAnswerStep = ConversationRoundStepMixin<
  ConversationRoundStepType.interimAnswer,
  InterimAnswerStepData
>;

export const createInterimAnswerStep = (data: InterimAnswerStepData): InterimAnswerStep => ({
  type: ConversationRoundStepType.interimAnswer,
  ...data,
});

export const isInterimAnswerStep = (step: ConversationRoundStep): step is InterimAnswerStep => {
  return step.type === ConversationRoundStepType.interimAnswer;
};

export type BackgroundAgentCompleteStep = ConversationRoundStepMixin<
  ConversationRoundStepType.backgroundAgentComplete,
  BackgroundExecutionState
>;

export const isBackgroundAgentCompleteStep = (
  step: ConversationRoundStep
): step is BackgroundAgentCompleteStep => {
  return step.type === ConversationRoundStepType.backgroundAgentComplete;
};

/**
 * Step type written by the removed `write_todos` tool. Conversations persisted before its removal
 * still carry such steps; they are dropped when loaded, so no runtime type describes them.
 */
export const LEGACY_TODOS_STEP_TYPE = 'update_todos';

export const isLegacyTodosStep = (step: { type: string }): boolean => {
  return step.type === LEGACY_TODOS_STEP_TYPE;
};

// ask_user_question step

export interface AskUserQuestionStepData {
  /** Id of the prompt that produced this step. Matches the entry in `state.prompt.responses` and the prompt request's `id`. */
  prompt_id: string;
  /** The questions presented to the user. */
  questions: AskUserQuestionItem[];
  /** Undefined while the step is pending; populated on resume back-fill. */
  answers?: AskUserQuestionAnswer[];
}

export type AskUserQuestionStep = ConversationRoundStepMixin<
  ConversationRoundStepType.askUserQuestion,
  AskUserQuestionStepData
>;

export const createAskUserQuestionStep = (data: AskUserQuestionStepData): AskUserQuestionStep => {
  return {
    type: ConversationRoundStepType.askUserQuestion,
    ...data,
  };
};

export const isAskUserQuestionStep = (step: ConversationRoundStep): step is AskUserQuestionStep => {
  return step.type === ConversationRoundStepType.askUserQuestion;
};

/**
 * A single skill deemed relevant to the current request, as surfaced in the
 * `<relevant_skills>` notification.
 */
export interface RelevantSkill {
  id: string;
  name: string;
  path: string;
  description: string;
  relevance_note?: string;
}

export interface RelevantSkillsStepData {
  skills: RelevantSkill[];
  /**
   * How the selection was produced:
   * - `implicit`: the pre-round automatic selection (fast-model call at round start).
   * - `explicit`: an on-demand result from `search_relevant_skills` invoked by the agent.
   */
  source: 'implicit' | 'explicit';
}

export type RelevantSkillsStep = ConversationRoundStepMixin<
  ConversationRoundStepType.relevantSkills,
  RelevantSkillsStepData
>;

export const createRelevantSkillsStep = (data: RelevantSkillsStepData): RelevantSkillsStep => {
  return {
    type: ConversationRoundStepType.relevantSkills,
    ...data,
  };
};

export const isRelevantSkillsStep = (step: ConversationRoundStep): step is RelevantSkillsStep => {
  return step.type === ConversationRoundStepType.relevantSkills;
};

export interface PreExecutionWorkflowStepData {
  /** Pre-rendered context from before-agent workflows, rendered to the model after the user message. */
  model_context?: string;
  /** State forwarded to after-execution workflows. Never rendered to the model. */
  workflow_context?: WorkflowContext;
}

export type PreExecutionWorkflowStep = ConversationRoundStepMixin<
  ConversationRoundStepType.preExecutionWorkflow,
  PreExecutionWorkflowStepData
>;

export const createPreExecutionWorkflowStep = (
  data: PreExecutionWorkflowStepData
): PreExecutionWorkflowStep => ({
  type: ConversationRoundStepType.preExecutionWorkflow,
  ...data,
});

export const isPreExecutionWorkflowStep = (
  step: ConversationRoundStep
): step is PreExecutionWorkflowStep => {
  return step.type === ConversationRoundStepType.preExecutionWorkflow;
};

export type ConversationRoundStep =
  | ToolCallStep
  | ReasoningStep
  | ModelReasoningStep
  | CompactionStep
  | BackgroundAgentCompleteStep
  | AskUserQuestionStep
  | RelevantSkillsStep
  | PreExecutionWorkflowStep
  | SubagentRosterUpdatedStep
  | SubstitutionStep
  | InjectedContextStep
  | DeliveredMessageStep
  | InterimAnswerStep;

/**
 * An entry in the active persistent-sub-agent roster.
 */
export interface SubagentRosterEntry {
  /** The name the parent addresses this sub-agent by (via `send_message`). */
  name: string;
  /** Role summary, sourced from the `description` param passed to `run_subagent`. */
  purpose?: string;
  /** The sub-agent's own conversation id. */
  conversation_id: string;
}

export interface SubagentRosterUpdatedStepData {
  /** Full active roster at time of emission. Latest entry supersedes older ones. */
  roster: SubagentRosterEntry[];
}

export type SubagentRosterUpdatedStep = ConversationRoundStepMixin<
  ConversationRoundStepType.subagentRosterUpdated,
  SubagentRosterUpdatedStepData
>;

export const createSubagentRosterUpdatedStep = (
  data: SubagentRosterUpdatedStepData
): SubagentRosterUpdatedStep => {
  return {
    type: ConversationRoundStepType.subagentRosterUpdated,
    ...data,
  };
};

export const isSubagentRosterUpdatedStep = (
  step: ConversationRoundStep
): step is SubagentRosterUpdatedStep => {
  return step.type === ConversationRoundStepType.subagentRosterUpdated;
};

export enum ConversationRoundStatus {
  /** round is currently being processed */
  inProgress = 'in_progress',
  /** the round is completed */
  completed = 'completed',
  /** round has been interrupted and is awaiting user input */
  awaitingPrompt = 'awaiting_prompt',
}

/**
 * Frontend-only derived status for a conversation in the sidebar list.
 * Computed client-side from the backend `read` flag, `ConversationRoundStatus`,
 * and the active-streams map — never returned directly by any API endpoint.
 */
export enum ConversationDisplayStatus {
  /** conversation has been read, no pending activity */
  read = 'read',
  /** conversation has new content the user hasn't seen */
  unread = 'unread',
  /** agent is actively streaming a response */
  inProgress = 'in_progress',
  /** agent is paused and waiting for user confirmation (HITL) */
  awaitingPrompt = 'awaiting_prompt',
  /** last round ended with an error */
  error = 'error',
}

/**
 * Stable identifier for a feedback chip. These values are stored in Elasticsearch;
 * the display label is resolved at render time via i18n so feedback data is
 * locale-independent and safe to use in cross-locale analytics.
 */
export type FeedbackChipId =
  | 'inaccurate'
  | 'incomplete'
  | 'didnt_follow_instructions'
  | 'accurate'
  | 'useful'
  | 'well_explained';

/**
 * User feedback submitted for a conversation round.
 *
 * Note: each new submission overwrites the previous one.
 */
export interface ConversationRoundFeedback {
  /** Thumbs up or thumbs down */
  vote: 'up' | 'down';
  /**
   * Stable chip IDs selected by the user. Stored as IDs (not display labels)
   * so they are locale-independent and safe to use in cross-locale analytics.
   */
  chips?: FeedbackChipId[];
  /** Optional free-text comment */
  comment?: string;
  /** ISO timestamp when the feedback was (most recently) submitted */
  submitted_at: string;
}

/**
 * Represents a round in a conversation, containing all the information
 * related to this particular round.
 */
export interface ConversationRound {
  /** unique id for this round */
  id: string;
  /** current status of the round */
  status: ConversationRoundStatus;
  /** persisted state to resume interrupted states */
  state?: RoundState;
  /** if status is awaiting_prompt, contains the current prompt requests */
  pending_prompts?: PromptRequest[];
  /** The user input that initiated the round */
  input: RoundInput;
  /** Origin metadata for the user input that initiated this round. */
  origin?: ConversationRoundOrigin;
  /** Author attribution for the round input, when known (an external system like Slack or GitHub, or a Kibana user). */
  author?: ConversationRoundAuthor;
  /** List of intermediate steps before the end result, such as tool calls */
  steps: ConversationRoundStep[];
  /** The final response from the assistant */
  response: AssistantResponse;
  /** when the round was started */
  started_at: string;
  /** time it took to first token, in ms */
  time_to_first_token: number;
  /** time it took to last token, in ms */
  time_to_last_token: number;
  /** Model Usage statistics for this round */
  model_usage: RoundModelUsageStats;
  /** when tracing is enabled, contains the traceId associated with this round */
  trace_id?: string | string[];
  /** Runtime configuration overrides that were applied to this round */
  configuration_overrides?: RuntimeAgentConfigurationOverrides;
  /**
   * Set when the round's last execution ended without an outcome (failed or aborted). The round
   * is `completed` with an empty `response.message`; the steps completed before the interruption
   * are kept.
   */
  interruption?: ExecutionInterruption;
}

export interface ConversationOrigin {
  /** Stable external conversation key, for example a Slack team/channel/thread identifier. */
  external_conversation_id: string;
}

export interface ConversationRoundAuthor {
  /** Stable author identifier (from the external system like Slack or GitHub, or the Kibana user). */
  id: string;
  /** Optional username / handle. */
  username?: string;
  /** Optional display name. */
  full_name?: string;
  /** Absent for external authors. */
  type?: UserPrincipalType;
}

/** The display-only part of an author a writer may supply. */
export type ConversationRoundAuthorDecoration = Pick<ConversationRoundAuthor, 'full_name'>;

export const getConversationRoundAuthorDisplayName = (
  author?: Pick<ConversationRoundAuthor, 'id' | 'username' | 'full_name'>
): string | undefined => {
  if (!author) {
    return undefined;
  }

  if (author.full_name) {
    return author.full_name;
  }

  return author.username;
};

/** External system the message comes from, for example Slack or GitHub. */
export enum ConversationOriginType {
  Slack = 'slack',
}

/**
 * Type of parent/child relationship between two conversations.
 * Set on the child's `parent_conversation.relation` field.
 */
export enum ConversationParentRelation {
  /** Child conversation is a persistent sub-agent spawned from the parent. */
  subagent = 'subagent',
  /** Child conversation is a thread started from the parent's history. */
  thread = 'thread',
}

/**
 * Link from a child conversation to its parent.
 */
export interface ConversationParentLink {
  id: string;
  relation: ConversationParentRelation;
  user?: UserIdAndName;
}

/** Whether the conversation is a thread of another conversation. */
export const isThread = (
  conversation?: Pick<Conversation, 'parent_conversation'>
): conversation is Required<Pick<Conversation, 'parent_conversation'>> =>
  conversation?.parent_conversation?.relation === ConversationParentRelation.thread;

export interface ConversationGetOptions {
  /** Leaves out the history a thread copied from its parent. */
  excludeThreadParentHistory?: boolean;
}

export interface ConversationRoundOrigin {
  /** External system the round input came from. */
  type: ConversationOriginType;
}

/**
 * LLM usage of a single connector within a round.
 */
export interface ConnectorModelUsageStats {
  /**
   * Id of the connector
   */
  connector_id: string;
  /**
   * Number of LLM calls done through this connector.
   */
  llm_calls: number;
  /**
   * Total number of input tokens sent to this connector.
   */
  input_tokens: number;
  /**
   * Total number of output tokens received from this connector.
   */
  output_tokens: number;
  /**
   * Number of input tokens served from cache, when reported by the provider.
   * Subset of `input_tokens` (cache reads), not additive.
   */
  cached_input_tokens?: number;
  /**
   * Model identifier for this connector, if available.
   */
  model?: string;
  /**
   * Number of reasoning (thinking) tokens, when reported by the provider.
   * Subset of `output_tokens`, not additive.
   */
  reasoning_tokens?: number;
}

export interface RoundModelUsageStats {
  /**
   * Id of the main connector used for this round
   */
  connector_id: string;
  /**
   * Number of LLM calls which were done during this round, across all connectors.
   */
  llm_calls: number;
  /**
   * Total number of input tokens sent this round, across all connectors.
   */
  input_tokens: number;
  /**
   * Total number of output tokens received this round, across all connectors.
   */
  output_tokens: number;
  /**
   * Number of input tokens served from cache this round, when reported by the provider.
   * Subset of `input_tokens` (cache reads), not additive.
   */
  cached_input_tokens?: number;
  /**
   * Model identifier of the main connector from the provider response, if available.
   */
  model?: string;
  /**
   * Total input tokens (including cached) of the agent's last LLM call this round.
   */
  last_call_input_tokens?: number;
  /**
   * Number of reasoning (thinking) tokens this round, when reported by the provider.
   * Subset of `output_tokens`, not additive.
   */
  reasoning_tokens?: number;
  /**
   * Per-connector breakdown of the round's LLM usage. When present, the entries sum up to the
   * top-level `llm_calls`, `input_tokens`, `output_tokens`, `cached_input_tokens` and
   * `reasoning_tokens`. The last two are only set when at least one entry reports them.
   * Absent on rounds persisted before the breakdown existed.
   */
  connectors?: ConnectorModelUsageStats[];
}

/**
 * Model usage of an execution whose usage is unknown (an interrupted run that never resolved its
 * provider). Exactly these four keys: `isZeroModelUsage` is a structural equality check.
 */
export const ZERO_MODEL_USAGE: RoundModelUsageStats = {
  connector_id: '',
  llm_calls: 0,
  input_tokens: 0,
  output_tokens: 0,
};

/** True when `usage` is structurally the {@link ZERO_MODEL_USAGE} sentinel. */
export const isZeroModelUsage = (usage: RoundModelUsageStats): boolean =>
  usage.connector_id === '' &&
  usage.llm_calls === 0 &&
  usage.input_tokens === 0 &&
  usage.output_tokens === 0 &&
  usage.cached_input_tokens === undefined &&
  usage.model === undefined &&
  usage.connectors === undefined;

/** Placeholder title assigned to a new conversation */
export const DEFAULT_CONVERSATION_TITLE = 'New conversation';

/** Maximum accepted length for a user chat message (`input` / `message`) */
export const CHAT_MESSAGE_MAX_LENGTH = 100_000;

/** Maximum steer length in characters. */
export const STEER_MESSAGE_MAX_LENGTH = 4_000;

/** Maximum accepted length for a client-supplied conversation title */
export const CONVERSATION_TITLE_MAX_LENGTH = 500;

/**
 * Defensive cap on the length of a conversation id accepted from a request.
 * Conversation ids are UUIDs, so this should be more than enough.
 */
export const CONVERSATION_ID_MAX_LENGTH = 256;

/** Maximum length of the display name a workflow may record on a user message it writes. */
export const USER_MESSAGE_AUTHOR_NAME_MAX_LENGTH = 256;

/** Maximum accepted length for a conversation metadata key */
export const CONVERSATION_METADATA_KEY_MAX_LENGTH = 256;

/**
 * Main structure representing a conversation with an agent.
 */
export interface Conversation {
  /** unique id for this conversation */
  id: string;
  /** id of the agent this conversation is bound to */
  agent_id: string;
  /** info of the owner of the discussion */
  user: UserIdAndName;
  /** title of the conversation */
  title: string;
  /** creation date */
  created_at: string;
  /** update date */
  updated_at: string;
  /** list of round for this conversation */
  rounds: ConversationRound[];
  /**
   * Conversation-level versioned attachments.
   * These attachments are shared across all rounds and can be referenced via attachment_refs.
   */
  attachments?: VersionedAttachment[];
  /**
   * Internal representation of the prompt storage state for the conversation.
   * Keeps track of which prompts have been answered and the response.
   */
  state?: ConversationInternalState;
  /**
   * Whether the conversation has been marked as read.
   * Any new or updated conversation has `read` set to `false` by default
   */
  read?: boolean;
  /** current status of the conversation */
  status?: ConversationRoundStatus;
  /** The run lock held by the conversation's current execution. */
  active_execution?: ActiveExecution;
  /**
   * Identifier of the bash/VFS workspace for this conversation.
   */
  workspace_id?: string;
  /**
   * When this conversation was created as a child of another, the link to the parent
   */
  parent_conversation?: ConversationParentLink;
  /** Access mode for the conversation. Missing values are treated as private. */
  access_control?: ConversationAccessControl;
  /** External origin used to resolve conversations submitted from an external system like Slack or GitHub. */
  origin?: ConversationOrigin;
  /**
   * Arbitrary key/value metadata seeded from a template or set by callers.
   * Stored in ES as a `flattened` field; typed values are recovered on read via the active template.
   */
  metadata?: Record<string, MetadataFieldValue>;
  /** ID of the template applied to this conversation. */
  template_id?: string;
  /** Version of the template as it was when it was last applied. */
  template_version?: number;
  /** Whether the conversation has been pinned by the user. */
  pinned?: boolean;
  /** Whether the conversation's history is presented as frozen in the UI. Purely presentational. */
  read_only?: boolean;
  /** Event timeline for this conversation. */
  events?: ConversationEvent[];
  /** Schema version of the stored events. */
  schema_version?: number;
  /** Per-execution feedback submitted by the user. Keyed by execution id. */
  feedback?: Record<string, ConversationRoundFeedback>;
}

/**
 * Internal storage for the conversation's arbitrary state.
 * Used for example to keep track of the prompt responses.
 */
export interface ConversationInternalState {
  prompt?: PromptStorageState;
  /**
   * Dynamic tool IDs that were added during conversation rounds.
   * These tools are persisted across rounds so they remain available.
   */
  dynamic_tool_ids?: string[];
  /**
   * Summary of the context up to its `summarized_up_to` cursor, rendered in place of it.
   * Generated when the context approaches the model's context window limit, possibly mid-round.
   * Reused across rounds until the next compaction replaces it.
   */
  compaction_summary?: CompactionSummary;
  /** Background sub-agent executions keyed by execution ID. */
  background_executions?: Record<string, BackgroundExecutionState>;
  /**
   * Map of persistent sub-agent name → sub agent entry describing the sub agent/run.
   */
  subagents?: Record<string, SubagentEntry>;
}

export interface SubagentEntry {
  /** ID of the child conversation. */
  conversation_id: string;
  /** Agent id backing this persistent sub-agent — either a real agent id or `SELF_AGENT_ID`. */
  agent_id: string;
}

export interface BackgroundExecutionCompletedAt {
  /** The round it was completed at. */
  round_id: string;
  /** If completion was resolved inside a round, the last tool call group ID before completion. */
  tool_call_group_id?: string;
}

export interface BackgroundExecutionState {
  /** The execution ID of the background sub-agent. */
  execution_id: string;
  /** The id of the sub-agent running it, when known. */
  agent_id?: string;
  /** Current status of the execution. */
  status: ExecutionStatus;
  /** The sub-agent's response, present when status is 'completed'. */
  response?: AssistantResponse;
  /** Error details, present when status is 'failed'. */
  error?: SerializedExecutionError;
  /** When and where the execution completed, for positioning the notification. */
  completed_at?: BackgroundExecutionCompletedAt;
}

/**
 * Identity of one attachment, without any of its version content.
 */
export type ConversationAttachmentSummary = Pick<VersionedAttachment, 'id' | 'type'>;

export type ConversationWithoutRounds = Omit<Conversation, 'rounds' | 'attachments'> & {
  /**
   * The conversation's active attachments, narrowed to their id and type: rows returned without
   * rounds exclude attachment content from the query's `_source`
   */
  attachments?: ConversationAttachmentSummary[];
};

export interface ConversationPermissions {
  rename: boolean;
  delete: boolean;
  update_access_control: boolean;
  feedback: boolean;
}

export type ConversationWithPermissions = Conversation & {
  permissions: ConversationPermissions;
};

export type ConversationWithoutRoundsWithPermissions = ConversationWithoutRounds & {
  permissions: ConversationPermissions;
  threads?: ThreadListResult;
};

export interface ConversationListResult {
  results: ConversationWithoutRoundsWithPermissions[];
  total: number;
}

export type Thread = Pick<
  Conversation,
  'id' | 'user' | 'title' | 'created_at' | 'updated_at' | 'read' | 'status'
> & {
  permissions: ConversationPermissions;
  /** The thread's first user message after `thread_started`, absent until someone writes in it. */
  user_message?: UserMessageEvent;
  /** User messages and agent responses after `thread_started`. */
  message_count?: number;
  /** Distinct users who wrote a message after `thread_started`. */
  participant_count?: number;
};

export interface ThreadListResult {
  results: Thread[];
  total: number;
}

/**
 * @deprecated The regenerate capability has been removed.
 */
export type ConversationAction = 'regenerate';

// Compaction summary types

/** Compact representation of a tool call in a compaction summary */
export interface CompactionToolCallSummary {
  tool_id: string;
  /** Short stringified summary of the params the tool was called with */
  params_summary: string;
}

/** Structured entity extracted during compaction */
export interface CompactionEntity {
  type: string;
  name: string;
}

/**
 * Structured data produced by the compaction pipeline.
 * Semantic fields (discussion_summary, user_intent, key_topics,
 * outcomes_and_decisions, unanswered_questions, entities) are LLM-generated.
 * Deterministic fields (tool_calls_summary, agent_actions)
 * are extracted programmatically from the round data.
 */
export interface CompactionStructuredData {
  discussion_summary: string;
  user_intent: string;
  key_topics: string[];
  outcomes_and_decisions: string[];
  agent_actions: string[];
  entities: CompactionEntity[];
  unanswered_questions: string[];
  tool_calls_summary: CompactionToolCallSummary[];
}

/**
 * Anchor of a compaction cursor: the summary covers the context timeline up to the end of the
 * cycle this anchor belongs to. Only ids that are stable across timeline re-serialization are
 * used: a tool call for a cycle with tool calls, the id of a non-step event (`user_message`,
 * execution terminal) otherwise.
 */
export type CompactionCursor = ToolCallRef | { event_id: string };

/**
 * Summary of the compacted part of the conversation.
 * Stored at the conversation level and reused across rounds
 * until the context window fills up again and regeneration is needed.
 */
export interface CompactionSummary {
  /**
   * What the summary covers: every cycle of the context timeline up to and including the one
   * holding the anchor; later cycles are visible verbatim. Absent on summaries written before
   * cycle-based compaction, which are translated on read from `covered_round_ids` /
   * `summarized_round_count`.
   */
  summarized_up_to?: CompactionCursor;
  /**
   * Number of rounds fully covered by the summary. Derived from `summarized_up_to` on write, for
   * readers that predate it.
   */
  summarized_round_count: number;
  /** When the summary was generated */
  created_at: string;
  /** Estimated token count of the serialized summary */
  token_count: number;
  /** Structured summary data */
  structured_data: CompactionStructuredData;
  /**
   * Ids of the rounds fully covered by the summary, in round order. Derived from
   * `summarized_up_to` on write, for readers that predate it.
   */
  covered_round_ids?: string[];
  /**
   * Definitions of the dynamic tools registered when the summary was generated, re-injected after
   * it since it hides the tool results that first carried them. Snapshotted rather than read
   * live so the rendered notice stays identical until the next compaction: a tool loaded later
   * is seen through its own tool result. Absent when no dynamic tool was registered.
   */
  dynamic_tools?: DynamicToolDefinition[];
}

/**
 * A tool reachable through the `execute_dynamic_tool` meta-tool, as written into the transcript.
 * `parameters` is the same JSON schema the provider receives for a natively bound tool.
 */
export interface DynamicToolDefinition {
  tool_id: string;
  description: string;
  parameters: ToolDefinitionWithSchema['schema'];
}
