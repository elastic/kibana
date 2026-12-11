/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderEvent } from '../base/events';
import type {
  NoticeTimelineEvent,
  ExecutionAbortedEvent,
  ExecutionFailedEvent,
  ExecutionPartialRunSummary,
  ExecutionStartedEvent,
  ExecutionTerminatedEvent,
} from './timeline_events';
import { TimelineEventType } from './timeline_events';
import type { ExecutionAbortReason, SerializedExecutionError } from '../agents/execution_status';
import type { ToolOrigin, ToolType } from '../tools/definition';
import type { ToolResult } from '../tools/tool_result';
import type { SurfacePayload } from './surface_payload';
import type {
  CompactionSummary,
  ConversationInternalState,
  ConversationRound,
  ConversationRoundAuthor,
  ConversationRoundOrigin,
  ConversationRoundStep,
  RoundInput,
  BackgroundExecutionState,
  DeliveredMessageStepData,
  InterimAnswerStepData,
  SubagentRosterEntry,
  SubstitutionStepData,
} from './conversation';
import type {
  PromptRequestSource,
  PromptRequest,
  AskUserQuestionItem,
  AskUserQuestionAnswer,
} from '../agents/prompts';
import type { VersionedAttachment } from '../attachments';
import type { ConversationAccessControl } from './access_control';
import type { UserIdAndName } from '../base/users';
import type { ApiReference } from '../apis';

export enum ChatEventType {
  toolCall = 'tool_call',
  browserToolCall = 'browser_tool_call',
  toolProgress = 'tool_progress',
  toolUi = 'tool_ui',
  toolResult = 'tool_result',
  reasoning = 'reasoning',
  modelReasoningChunk = 'model_reasoning_chunk',
  modelReasoning = 'model_reasoning',
  messageChunk = 'message_chunk',
  messageComplete = 'message_complete',
  thinkingComplete = 'thinking_complete',
  promptRequest = 'prompt_request',
  roundStarted = 'round_started',
  roundComplete = 'round_complete',
  roundInterrupted = 'round_interrupted',
  conversationCreated = 'conversation_created',
  conversationUpdated = 'conversation_updated',
  conversationIdSet = 'conversation_id_set',
  compactionStarted = 'compaction_started',
  compactionCompleted = 'compaction_completed',
  backgroundAgentComplete = 'background_agent_complete',
  messageDelivered = 'message_delivered',
  interimAnswer = 'interim_answer',
  subagentRosterUpdated = 'subagent_roster_updated',
  userQuestionAsked = 'user_question_asked',
  userQuestionAnswered = 'user_question_answered',
  substitutionApplied = 'substitution_applied',
}

export type ChatEventBase<
  TEventType extends ChatEventType,
  TData extends Record<string, any>,
> = AgentBuilderEvent<TEventType, TData>;

// Tool call

export interface ToolCallEventData {
  tool_call_id: string;
  tool_id: string;
  params: Record<string, unknown>;
  tool_call_group_id?: string;
  tool_origin?: ToolOrigin;
  tool_type?: ToolType;
  /** Short description, provided by the model, of what the agent is doing with this call. */
  intent?: string;
}

export type ToolCallEvent = ChatEventBase<ChatEventType.toolCall, ToolCallEventData>;

export const isToolCallEvent = (event: AgentBuilderEvent<string, any>): event is ToolCallEvent => {
  return event.type === ChatEventType.toolCall;
};

export interface BrowserToolCallEventData {
  tool_call_id: string;
  tool_id: string;
  params: Record<string, unknown>;
}

export type BrowserToolCallEvent = ChatEventBase<
  ChatEventType.browserToolCall,
  BrowserToolCallEventData
>;

export const isBrowserToolCallEvent = (
  event: AgentBuilderEvent<string, any>
): event is BrowserToolCallEvent => {
  return event.type === ChatEventType.browserToolCall;
};

// Tool progress

export interface ToolProgressEventData {
  tool_call_id: string;
  message: string;
  metadata?: Record<string, string>;
}

export type ToolProgressEvent = ChatEventBase<ChatEventType.toolProgress, ToolProgressEventData>;

export const isToolProgressEvent = (
  event: AgentBuilderEvent<string, any>
): event is ToolProgressEvent => {
  return event.type === ChatEventType.toolProgress;
};

// Tool UI events

export interface ToolUiEventData<TEvent = string, TData extends object = object> {
  tool_id: string;
  tool_call_id: string;
  custom_event: TEvent;
  data: TData;
}

export type ToolUiEvent<
  TEvent extends string = string,
  TData extends object = object,
> = ChatEventBase<ChatEventType.toolUi, ToolUiEventData<TEvent, TData>>;

export const isToolUiEvent = <TEvent extends string = string, TData extends object = object>(
  event: AgentBuilderEvent<string, any>,
  customType?: TEvent
): event is ToolUiEvent<TEvent, TData> => {
  if (event.type !== ChatEventType.toolUi) {
    return false;
  }
  return customType ? event.data.custom_event === customType : true;
};

// Tool result

export interface ToolResultEventData {
  tool_call_id: string;
  tool_id: string;
  results: ToolResult[];
}

export type ToolResultEvent = ChatEventBase<ChatEventType.toolResult, ToolResultEventData>;

export const isToolResultEvent = (
  event: AgentBuilderEvent<string, any>
): event is ToolResultEvent => {
  return event.type === ChatEventType.toolResult;
};

// Prompt request

export interface PromptRequestEventData {
  prompt: PromptRequest;
  source: PromptRequestSource;
}

export type PromptRequestEvent = ChatEventBase<ChatEventType.promptRequest, PromptRequestEventData>;

export const isPromptRequestEvent = (
  event: AgentBuilderEvent<string, any>
): event is PromptRequestEvent => {
  return event.type === ChatEventType.promptRequest;
};

// Ask-user-question lifecycle

export interface UserQuestionAskedEventData {
  prompt_id: string;
  questions: AskUserQuestionItem[];
}

export type UserQuestionAskedEvent = ChatEventBase<
  ChatEventType.userQuestionAsked,
  UserQuestionAskedEventData
>;

export const isUserQuestionAskedEvent = (
  event: AgentBuilderEvent<string, any>
): event is UserQuestionAskedEvent => {
  return event.type === ChatEventType.userQuestionAsked;
};

export const createUserQuestionAskedEvent = (
  data: UserQuestionAskedEventData
): UserQuestionAskedEvent => {
  return {
    type: ChatEventType.userQuestionAsked,
    data,
  };
};

export interface UserQuestionAnsweredEventData {
  prompt_id: string;
  answers: AskUserQuestionAnswer[];
}

export type UserQuestionAnsweredEvent = ChatEventBase<
  ChatEventType.userQuestionAnswered,
  UserQuestionAnsweredEventData
>;

export const isUserQuestionAnsweredEvent = (
  event: AgentBuilderEvent<string, any>
): event is UserQuestionAnsweredEvent => {
  return event.type === ChatEventType.userQuestionAnswered;
};

export const createUserQuestionAnsweredEvent = (
  data: UserQuestionAnsweredEventData
): UserQuestionAnsweredEvent => {
  return {
    type: ChatEventType.userQuestionAnswered,
    data,
  };
};

// reasoning

export interface ReasoningEventData {
  /** plain text reasoning content */
  reasoning: string;
  /**
   * when reasoning is bound to a tool call, the corresponding tool call ID
   * @deprecated No longer produced; kept for conversations stored before tool call intent.
   */
  tool_call_id?: string;
  /** when reasoning is bound to a tool call, the corresponding tool call group */
  tool_call_group_id?: string;
  /** if true, will not be persisted or displaying in the thinking panel, only displayed as "current thinking" **/
  transient?: boolean;
}

export type ReasoningEvent = ChatEventBase<ChatEventType.reasoning, ReasoningEventData>;

export const isReasoningEvent = (
  event: AgentBuilderEvent<string, any>
): event is ReasoningEvent => {
  return event.type === ChatEventType.reasoning;
};

export interface ModelReasoningChunkEventData {
  /** ID of the LLM response this chunk is bound to, shared with its `message_chunk` events */
  message_id: string;
  /** chunk (reasoning text delta) */
  text_chunk: string;
}

export type ModelReasoningChunkEvent = ChatEventBase<
  ChatEventType.modelReasoningChunk,
  ModelReasoningChunkEventData
>;

export const isModelReasoningChunkEvent = (
  event: AgentBuilderEvent<string, any>
): event is ModelReasoningChunkEvent => {
  return event.type === ChatEventType.modelReasoningChunk;
};

// Model reasoning

export interface ModelReasoningEventData {
  /** ID of the LLM response this reasoning is bound to, shared with its `model_reasoning_chunk` events */
  message_id: string;
  /** full reasoning text of the LLM response */
  reasoning: string;
  /** when the LLM response produced tool calls, the corresponding tool call group ID */
  tool_call_group_id?: string;
}

export type ModelReasoningEvent = ChatEventBase<
  ChatEventType.modelReasoning,
  ModelReasoningEventData
>;

export const isModelReasoningEvent = (
  event: AgentBuilderEvent<string, any>
): event is ModelReasoningEvent => {
  return event.type === ChatEventType.modelReasoning;
};

// Message chunk

export interface MessageChunkEventData {
  /** ID of the message this chunk is bound to */
  message_id: string;
  /** chunk (text delta) */
  text_chunk: string;
}

export type MessageChunkEvent = ChatEventBase<ChatEventType.messageChunk, MessageChunkEventData>;

export const isMessageChunkEvent = (
  event: AgentBuilderEvent<string, any>
): event is MessageChunkEvent => {
  return event.type === ChatEventType.messageChunk;
};

// Message complete

export interface MessageCompleteEventData {
  /** ID of the message */
  message_id: string;
  /** full text content of the message */
  message_content: string;
  /** optional structured data */
  structured_output?: object;
}

export type MessageCompleteEvent = ChatEventBase<
  ChatEventType.messageComplete,
  MessageCompleteEventData
>;

export const isMessageCompleteEvent = (
  event: AgentBuilderEvent<string, any>
): event is MessageCompleteEvent => {
  return event.type === ChatEventType.messageComplete;
};

// Thinking complete

export interface ThinkingCompleteEventData {
  /** time elapsed from round start to first token arrival, in ms */
  time_to_first_token: number;
}

export type ThinkingCompleteEvent = ChatEventBase<
  ChatEventType.thinkingComplete,
  ThinkingCompleteEventData
>;

export const isThinkingCompleteEvent = (
  event: AgentBuilderEvent<string, any>
): event is ThinkingCompleteEvent => {
  return event.type === ChatEventType.thinkingComplete;
};

// Round started

export interface RoundStartedEventData {
  /** id of the round that started; matches the eventual `round_complete` round id */
  round_id: string;
  /** the processed input driving the round (what the round's `input` will be) */
  input: RoundInput;
  /** ISO timestamp the round started at (the round's `started_at`) */
  started_at: string;
  /** author of the round, when known */
  author?: ConversationRoundAuthor;
  /** origin of the round, for externally-originated rounds */
  origin?: ConversationRoundOrigin;
  /** true when this round resumed a paused (HITL) round */
  resumed?: boolean;
}

export type RoundStartedEvent = ChatEventBase<ChatEventType.roundStarted, RoundStartedEventData>;

export const isRoundStartedEvent = (
  event: AgentBuilderEvent<string, any>
): event is RoundStartedEvent => {
  return event.type === ChatEventType.roundStarted;
};

// Round complete

export interface RoundCompleteEventData {
  /** round that was completed */
  round: ConversationRound;
  /** if true, it means the round was resumed, so we need to replace the last one instead of adding a new one */
  resumed?: boolean;
  /**
   * Present only on a resumed round. Carries the resume execution (`exec_k`) as its own round so the
   * persistence layer can append it to the timeline append-only, without rewriting the pause.
   */
  resume_execution?: {
    follow_up_round: ConversationRound;
  };
  /** if the prompt state was updated during the round, contains the up-to-date version */
  conversation_state?: ConversationInternalState;
  /**
   * Updated conversation-level attachments after this round.
   **/
  attachments?: VersionedAttachment[];
  /**
   * The notice events produced by this round. Attachment lifecycle events: `chat_input` changes
   * (attachments sent with the message) and `execution` changes (made by tools). And the
   * `skill_loaded` events of the skills its tools loaded. Persisted alongside the round's events.
   */
  notice_events?: NoticeTimelineEvent[];
  /**
   * Set when this round initialized the bash/VFS workspace for this conversation.
   */
  workspace_id?: string;
}

export type RoundCompleteEvent = ChatEventBase<
  ChatEventType.roundComplete,
  RoundCompleteEventData
> & {
  /** The response message rendered for the round's surface, added at callback delivery. */
  surface_payload?: SurfacePayload;
};

export const isRoundCompleteEvent = (
  event: AgentBuilderEvent<string, any>
): event is RoundCompleteEvent => {
  return event.type === ChatEventType.roundComplete;
};

// Round interrupted

/** The two ways an execution can end without an outcome. */
export type ExecutionInterruptionType = 'failed' | 'aborted';

/** The run errored; `error` is exactly what the client received. */
export interface ExecutionFailedInterruption {
  type: 'failed';
  error: SerializedExecutionError;
}

/** The run was cancelled; `aborted_by` tells where the abort came from, when known. */
export interface ExecutionAbortedInterruption {
  type: 'aborted';
  aborted_by?: ExecutionAbortReason;
}

/** How an execution was interrupted. */
export type ExecutionInterruption = ExecutionFailedInterruption | ExecutionAbortedInterruption;

/**
 * Emitted by the agent handler when the run errors (or is cancelled) after it started: what is
 * known about the partial run, so the runner can persist it as a failed / aborted execution.
 * Internal plumbing — stripped from consumer-facing streams like `round_started`.
 */
export interface RoundInterruptedEventData {
  /** The runner's round id (the persisted id differs for a HITL resume). */
  round_id: string;
  started_at: string;
  /**
   * The processed round input, as the success path stores it on the round: inline attachments
   * replaced by refs, refs accessed during the run merged in, `attachment_context` rendered.
   */
  input: RoundInput;
  /** Steps completed before the interruption, in order. */
  steps: ConversationRoundStep[];
  summary: ExecutionPartialRunSummary;
  /** Full attachment state at interruption time, same source as `RoundCompleteEventData.attachments`. */
  attachments: VersionedAttachment[];
  /** `chat_input` and `execution` attachment changes and skill loads, built as for `round_complete`. */
  notice_events?: NoticeTimelineEvent[];
  workspace_id?: string;
  /** True when the interrupted run was a HITL resume of a paused round. */
  resumed?: boolean;
  /** Compaction summary at interruption time, when the run compacted its context. */
  compaction_summary?: CompactionSummary;
}

export type RoundInterruptedEvent = ChatEventBase<
  ChatEventType.roundInterrupted,
  RoundInterruptedEventData
>;

export const isRoundInterruptedEvent = (
  event: AgentBuilderEvent<string, any>
): event is RoundInterruptedEvent => {
  return event.type === ChatEventType.roundInterrupted;
};

// conversation created

export interface ConversationCreatedEventData {
  conversation_id: string;
  title: string;
  access_control: ConversationAccessControl;
  user: UserIdAndName;
}

export type ConversationCreatedEvent = ChatEventBase<
  ChatEventType.conversationCreated,
  ConversationCreatedEventData
>;

export const isConversationCreatedEvent = (
  event: AgentBuilderEvent<string, any>
): event is ConversationCreatedEvent => {
  return event.type === ChatEventType.conversationCreated;
};

// conversation updated

export interface ConversationUpdatedEventData {
  conversation_id: string;
  title: string;
  access_control: ConversationAccessControl;
}

export type ConversationUpdatedEvent = ChatEventBase<
  ChatEventType.conversationUpdated,
  ConversationUpdatedEventData
>;

export const isConversationUpdatedEvent = (
  event: AgentBuilderEvent<string, any>
): event is ConversationUpdatedEvent => {
  return event.type === ChatEventType.conversationUpdated;
};

// conversation id set

export interface ConversationIdSetEventData {
  conversation_id: string;
}

export type ConversationIdSetEvent = ChatEventBase<
  ChatEventType.conversationIdSet,
  ConversationIdSetEventData
>;

export const isConversationIdSetEvent = (
  event: AgentBuilderEvent<string, any>
): event is ConversationIdSetEvent => {
  return event.type === ChatEventType.conversationIdSet;
};

// Compaction started

export interface CompactionStartedEventData {
  /** Estimated token count before compaction */
  token_count_before: number;
}

export type CompactionStartedEvent = ChatEventBase<
  ChatEventType.compactionStarted,
  CompactionStartedEventData
>;

export const isCompactionStartedEvent = (
  event: AgentBuilderEvent<string, any>
): event is CompactionStartedEvent => {
  return event.type === ChatEventType.compactionStarted;
};

// Compaction completed

export interface CompactionCompletedEventData {
  /** Estimated token count before compaction */
  token_count_before: number;
  /** Estimated token count after compaction */
  token_count_after: number;
  /** Number of cycles that were summarized */
  summarized_cycle_count: number;
}

export type CompactionCompletedEvent = ChatEventBase<
  ChatEventType.compactionCompleted,
  CompactionCompletedEventData
>;

export const isCompactionCompletedEvent = (
  event: AgentBuilderEvent<string, any>
): event is CompactionCompletedEvent => {
  return event.type === ChatEventType.compactionCompleted;
};

export interface BackgroundAgentCompleteEventData {
  execution: BackgroundExecutionState;
}

export type BackgroundAgentCompleteEvent = ChatEventBase<
  ChatEventType.backgroundAgentComplete,
  BackgroundAgentCompleteEventData
>;

export const isBackgroundAgentCompleteEvent = (
  event: AgentBuilderEvent<string, any>
): event is BackgroundAgentCompleteEvent => {
  return event.type === ChatEventType.backgroundAgentComplete;
};

export type MessageDeliveredEventData = DeliveredMessageStepData;

export type MessageDeliveredEvent = ChatEventBase<
  ChatEventType.messageDelivered,
  MessageDeliveredEventData
>;

export const createMessageDeliveredEvent = (
  data: MessageDeliveredEventData
): MessageDeliveredEvent => ({
  type: ChatEventType.messageDelivered,
  data,
});

export const isMessageDeliveredEvent = (
  event: AgentBuilderEvent<string, any>
): event is MessageDeliveredEvent => {
  return event.type === ChatEventType.messageDelivered;
};

/** Moves the current answer into a step; subsequent chunks start a new answer. */
export type InterimAnswerEventData = InterimAnswerStepData;

export type InterimAnswerEvent = ChatEventBase<ChatEventType.interimAnswer, InterimAnswerEventData>;

export const createInterimAnswerEvent = (data: InterimAnswerEventData): InterimAnswerEvent => ({
  type: ChatEventType.interimAnswer,
  data,
});

export const isInterimAnswerEvent = (
  event: AgentBuilderEvent<string, any>
): event is InterimAnswerEvent => {
  return event.type === ChatEventType.interimAnswer;
};

export interface SubagentRosterUpdatedEventData {
  /** Full active roster at time of emission. */
  roster: SubagentRosterEntry[];
}

export type SubagentRosterUpdatedEvent = ChatEventBase<
  ChatEventType.subagentRosterUpdated,
  SubagentRosterUpdatedEventData
>;

export const createSubagentRosterUpdatedEvent = (
  roster: SubagentRosterEntry[]
): SubagentRosterUpdatedEvent => ({
  type: ChatEventType.subagentRosterUpdated,
  data: { roster },
});

export const isSubagentRosterUpdatedEvent = (
  event: AgentBuilderEvent<string, any>
): event is SubagentRosterUpdatedEvent => {
  return event.type === ChatEventType.subagentRosterUpdated;
};

// Substitution applied

export type SubstitutionAppliedEventData = SubstitutionStepData;

export type SubstitutionAppliedEvent = ChatEventBase<
  ChatEventType.substitutionApplied,
  SubstitutionAppliedEventData
>;

export const createSubstitutionAppliedEvent = (
  data: SubstitutionAppliedEventData
): SubstitutionAppliedEvent => ({
  type: ChatEventType.substitutionApplied,
  data,
});

export const isSubstitutionAppliedEvent = (
  event: AgentBuilderEvent<string, any>
): event is SubstitutionAppliedEvent => {
  return event.type === ChatEventType.substitutionApplied;
};

/**
 * Custom type of the `tool_ui` event `execute_api` sends after a successful call to an API that
 * is not read-only, in a conversation execution.
 */
export const API_STATE_CHANGED_UI_EVENT = 'api_state_changed' as const;

/**
 * Payload of an {@link API_STATE_CHANGED_UI_EVENT} event, including the operation that ran and
 * the request it was dispatched as.
 */
export interface ApiStateChangedEventData extends ApiReference {
  /** HTTP method the operation was dispatched with, e.g. `POST`. */
  method: string;
  /** Request path the operation was dispatched to, with path parameters resolved. */
  path: string;
}

export const isApiStateChangedEvent = (
  event: ChatEvent
): event is ToolUiEvent<typeof API_STATE_CHANGED_UI_EVENT, ApiStateChangedEventData> => {
  return isToolUiEvent<typeof API_STATE_CHANGED_UI_EVENT, ApiStateChangedEventData>(
    event,
    API_STATE_CHANGED_UI_EVENT
  );
};

/**
 * All types of events that can be emitted from an agent execution.
 */
export type ChatAgentEvent =
  | ToolCallEvent
  | BrowserToolCallEvent
  | ToolProgressEvent
  | ToolUiEvent
  | ToolResultEvent
  | PromptRequestEvent
  | ReasoningEvent
  | ModelReasoningChunkEvent
  | ModelReasoningEvent
  | MessageChunkEvent
  | MessageCompleteEvent
  | ThinkingCompleteEvent
  | RoundStartedEvent
  | RoundCompleteEvent
  | RoundInterruptedEvent
  | CompactionStartedEvent
  | CompactionCompletedEvent
  | BackgroundAgentCompleteEvent
  | MessageDeliveredEvent
  | InterimAnswerEvent
  | SubagentRosterUpdatedEvent
  | SubstitutionAppliedEvent
  | UserQuestionAskedEvent
  | UserQuestionAnsweredEvent;

export const isExecutionStartedEvent = (
  event: AgentBuilderEvent<string, any>
): event is ExecutionStartedEvent => {
  return event.type === TimelineEventType.executionStarted;
};

export const isExecutionTerminatedEvent = (
  event: AgentBuilderEvent<string, any>
): event is ExecutionTerminatedEvent => {
  return event.type === TimelineEventType.executionTerminated;
};

export const isExecutionFailedEvent = (
  event: AgentBuilderEvent<string, any>
): event is ExecutionFailedEvent => {
  return event.type === TimelineEventType.executionFailed;
};

export const isExecutionAbortedEvent = (
  event: AgentBuilderEvent<string, any>
): event is ExecutionAbortedEvent => {
  return event.type === TimelineEventType.executionAborted;
};

/**
 * All types of events that can be emitted from the chat API.
 */
export type ChatEvent =
  | ChatAgentEvent
  | ConversationCreatedEvent
  | ConversationUpdatedEvent
  | ConversationIdSetEvent
  | ExecutionStartedEvent
  | ExecutionTerminatedEvent
  | ExecutionFailedEvent
  | ExecutionAbortedEvent;
