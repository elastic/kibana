/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PromptRequest, PromptResponse } from '../agents/prompts';
import type { ExecutionAbortReason, SerializedExecutionError } from '../agents/execution_status';
import type { RuntimeAgentConfigurationOverrides } from '../agents/definition';
import type { Attachment, AttachmentVersionRef } from '../attachments';
import type {
  AssistantResponse,
  ConversationRoundStep,
  ConversationRoundOrigin,
  RoundInput,
  RoundModelUsageStats,
} from './conversation';
import type { RoundState } from './round_state';
import type { UserPrincipalType } from '../base/users';
import type { ExecutionInterruption } from './events';
import type {
  ConversationAccessControlEntryInput,
  ConversationAccessControlMode,
} from './access_control/types';

/**
 * The projection format that new writes are stamped at.
 */
export const CONVERSATION_SCHEMA_VERSION = 1;

/**
 * The floor for "this document carries a stored events projection".
 */
export const MIN_EVENTS_NATIVE_SCHEMA_VERSION = 1;

export const isEventsNativeVersion = (version: number | undefined): version is number =>
  typeof version === 'number' && version >= MIN_EVENTS_NATIVE_SCHEMA_VERSION;

/** The kind of participant that produced a timeline event. */
export enum EventActorType {
  /** An authenticated Kibana user. */
  user = 'user',
  /** An agent run. */
  agent = 'agent',
  /** An external system (e.g. Slack, GitHub). */
  external = 'external',
  /** Kibana itself (lifecycle/audit bookkeeping). */
  system = 'system',
}

/**
 * Records who produced a timeline event.
 */
export interface EventActor {
  /** The kind of participant. */
  type: EventActorType;
  /**
   * Stable participant identifier. For an `external` actor this is the external system's own
   * user id, stored raw (e.g. the Slack user id, not prefixed); `origin.type` says which system
   * it belongs to. The external thread/conversation id lives on the conversation, at
   * `conversation.origin.external_conversation_id`, not here.
   */
  id: string;
  /** Optional username / handle. */
  username?: string;
  /** Optional display name. */
  full_name?: string;
  /** Kept apart from `type` so a service account's messages still read back as user messages. */
  principal_type?: UserPrincipalType;
  /** For external actors, the origin the event came from (which system). */
  origin?: ConversationRoundOrigin;
}

/** Display name of an event actor, or `undefined` when it has neither a full name nor a username. */
export const getEventActorDisplayName = (actor: EventActor): string | undefined =>
  actor.full_name || actor.username;

/**
 * Whether a chat request executes the agent. `never` appends the user message to the conversation
 * and returns, leaving the execution options unused.
 */
export enum ChatTriggerMode {
  Always = 'always',
  Never = 'never',
}

/**
 * What caused an agent run to start.
 */
export enum TimelineTriggerType {
  /** A user message. */
  userMessage = 'user_message',
  /** A message another agent posted, such as a background sub-agent's report. */
  agentMessage = 'agent_message',
  /** A human answering a prompt (HITL resume). */
  promptResponse = 'prompt_response',
  /** A scheduled task, no user present. */
  schedule = 'schedule',
  /** An external system. */
  external = 'external',
  /** A user mentioning the agent (`@agent`) in a shared conversation. */
  agentMention = 'agent_mention',
}

/** The set of timeline event types supported in the MVP. */
export enum TimelineEventType {
  // Content
  userMessage = 'user_message',
  agentMessage = 'agent_message',
  promptResponse = 'prompt_response',
  // Execution lifecycle
  executionStarted = 'execution_started',
  executionStep = 'execution_step',
  executionTerminated = 'execution_terminated',
  executionFailed = 'execution_failed',
  executionAborted = 'execution_aborted',
  // Attachment lifecycle
  attachmentAdded = 'attachment_added',
  attachmentUpdated = 'attachment_updated',
  attachmentDeleted = 'attachment_deleted',
  attachmentRestored = 'attachment_restored',
  // Skills
  skillLoaded = 'skill_loaded',
  // Threads
  threadStarted = 'thread_started',
  threadCreated = 'thread_created',
}

/** Fields the server fills in when an event is accepted; absent on producer input. */
export interface ServerAssignedEventFields {
  id: string;
  created_at: string;
  actor: EventActor;
}

/**
 * Unconstrained event envelope — works for both built-in and custom event types.
 * `TType` is open here; `BaseTimelineEventInput` re-adds the `TimelineEventType` constraint so
 * the closed `TimelineEvent` union and all existing narrowing remain unaffected.
 */
export interface ConversationEventInput<
  TType extends string = string,
  TData = object,
> extends Partial<ServerAssignedEventFields> {
  /** The event type discriminator. */
  type: TType;
  /** The type-specific payload. */
  data: TData;
  /** The run this event belongs to, for lifecycle events. */
  execution_id?: string;
  /** The content event that triggered the run this event belongs to. */
  trigger_event_id?: string;
}

/** A stored conversation event: producer fields plus server-assigned fields made required. */
export type ConversationEvent<
  TType extends string = string,
  TData = object,
> = ConversationEventInput<TType, TData> & ServerAssignedEventFields;

/** The fields a producer supplies for a timeline event. */
export type BaseTimelineEventInput<TType extends TimelineEventType, TData> = ConversationEventInput<
  TType,
  TData
>;

/**
 * A stored timeline event: the producer fields, plus the server-assigned `id`, `created_at`, and
 * `actor` made required.
 */
export type BaseTimelineEvent<TType extends TimelineEventType, TData> = ConversationEvent<
  TType,
  TData
>;

/** A message from a user, stored the moment it arrives, apart from any run. */
export interface UserMessageEventData {
  message: string;
  /** @deprecated Inline attachments of legacy messages, migrated to conversation attachments on read. */
  attachments?: Attachment[];
  /** @deprecated Written before attachment events became the source of truth; read-only. */
  attachment_refs?: AttachmentVersionRef[];
  /** @deprecated Written before attachment events became the source of truth; read-only. */
  attachment_context?: string;
  /**
   * Set only by the steer endpoint: the message was sent while the execution with this timeline
   * id (see `timelineExecutionId`) held the conversation lock, for that run, or the resume of its
   * pause, to read at its next check. No other execution reads it; once that run is over the
   * message is settled, read or not.
   */
  steer?: { execution_id: string };
}
export type UserMessageEvent = BaseTimelineEvent<
  TimelineEventType.userMessage,
  UserMessageEventData
>;

/** Narrows any event shape, raw or processed, to its `user_message` member. */
export const isUserMessageEvent = <E extends { type: string }>(
  event: E
): event is Extract<E, { type: TimelineEventType.userMessage }> =>
  event.type === TimelineEventType.userMessage;

/** A `user_message` stamped by the steer endpoint (see `UserMessageEventData.steer`). */
export const isSteerMessageEvent = (event: {
  type: string;
  data?: unknown;
}): event is UserMessageEvent =>
  isUserMessageEvent(event) && (event as UserMessageEvent).data.steer !== undefined;

export interface AgentMessageEventData {
  message: string;
}
/**
 * A message posted by an agent that is not this conversation's run, such as a background
 * sub-agent reporting back. Text only; a run starts from it or reads it later.
 */
export type AgentMessageEvent = BaseTimelineEvent<
  TimelineEventType.agentMessage,
  AgentMessageEventData
>;

/** A message that starts a run or is read by the next one, whoever posted it. */
export type MessageEvent = UserMessageEvent | AgentMessageEvent;

/** Marks the start of a thread's own history; the link to its parent lives on the conversation. */
export interface ThreadStartedEventData {
  cut_event_id?: string;
}
/** The first event of a thread's own history, after the events copied from its parent. */
export type ThreadStartedEvent = BaseTimelineEvent<
  TimelineEventType.threadStarted,
  ThreadStartedEventData
>;

export interface ThreadCreatedEventData {
  /** The thread's conversation id. */
  conversation_id: string;
  /** The last parent event the thread copied, absent when it copied none. */
  cut_event_id?: string;
}
/** Written on the parent when a thread is started from it. */
export type ThreadCreatedEvent = BaseTimelineEvent<
  TimelineEventType.threadCreated,
  ThreadCreatedEventData
>;

export const isThreadStartedEvent = (event: { type: string }): event is ThreadStartedEvent =>
  event.type === TimelineEventType.threadStarted;

export const isThreadCreatedEvent = (event: { type: string }): event is ThreadCreatedEvent =>
  event.type === TimelineEventType.threadCreated;

/** True for the standalone events a thread writes, on itself or on its parent. */
export const isThreadEvent = (event: {
  type: string;
}): event is ThreadStartedEvent | ThreadCreatedEvent =>
  isThreadStartedEvent(event) || isThreadCreatedEvent(event);

export const isMessageEvent = <E extends { type: string }>(
  event: E
): event is Extract<
  E,
  { type: TimelineEventType.userMessage } | { type: TimelineEventType.agentMessage }
> => event.type === TimelineEventType.userMessage || event.type === TimelineEventType.agentMessage;

/** A human's answer to a `prompt_requested` event. Resumes a specific run; does not start one. */
export interface PromptResponseEventData {
  /** The `prompt_requested` event this answers. */
  prompt_requested_event_id: string;
  /** The responses, keyed by prompt id. */
  responses: Record<string, PromptResponse>;
  /** Resume input lives here because a resume has no user_message event. */
  input?: RoundInput;
}
export type PromptResponseEvent = BaseTimelineEvent<
  TimelineEventType.promptResponse,
  PromptResponseEventData
>;

/** Marks the start of an agent run. */
export interface ExecutionStartedEventData {
  /** What caused the run to start. */
  trigger_type: TimelineTriggerType;
}
export type ExecutionStartedEvent = BaseTimelineEvent<
  TimelineEventType.executionStarted,
  ExecutionStartedEventData
>;

/** A single completed step of an agent run. */
export interface ExecutionStepEventData {
  step: ConversationRoundStep;
  sequence: number;
}
export type ExecutionStepEvent = BaseTimelineEvent<
  TimelineEventType.executionStep,
  ExecutionStepEventData
>;

/**
 * The run summary: everything describing the execution itself, independent of how it ended.
 */
export interface ExecutionRunSummary {
  /** The intermediate steps (tool calls, reasoning, etc.). */
  steps?: ConversationRoundStep[];
  /** Model usage statistics for the run. */
  model_usage: RoundModelUsageStats;
  /** Time to first token, in ms. */
  time_to_first_token: number;
  /** Time to last token, in ms. */
  time_to_last_token: number;
  /** When tracing is enabled, the trace id(s) for the run. */
  trace_id?: string | string[];
  /** Round-level persisted resume state, when present. Carried so rounds round-trip losslessly. */
  state?: RoundState;
  /** Runtime configuration overrides applied to the run, when present. */
  configuration_overrides?: RuntimeAgentConfigurationOverrides;
}

/** How an execution ended: a final response, or a pause to ask the human (HITL). */
export type ExecutionOutcome =
  | { type: 'responded'; response: AssistantResponse }
  | { type: 'prompt_requested'; prompts: PromptRequest[] };

/**
 * The terminal event of a run and the source of truth for it: the run summary plus the outcome.
 * Unifies what were previously `execution_completed` (responded) and `prompt_requested` (paused) —
 * both are emitted at the end of an execution and carry the same run data, so they differ only in
 * the outcome.
 */
export interface ExecutionTerminatedEventData extends ExecutionRunSummary {
  outcome: ExecutionOutcome;
}
export type ExecutionTerminatedEvent = BaseTimelineEvent<
  TimelineEventType.executionTerminated,
  ExecutionTerminatedEventData
>;

/**
 * The run summary of an execution that did not complete. Same fields as `ExecutionRunSummary`
 * minus `steps` (stored as separate `execution_step` events) and `state` (an interrupted
 * execution is never resumed). `time_to_first_token` is optional: the interruption writes never
 * set it (unknown when no answer streamed); it appears only on re-serialisations of a round whose
 * paused execution had a non-zero value, so that rounds → events → rounds is an identity.
 *
 * Invariants: an execution has at most one terminal event (`execution_terminated`,
 * `execution_failed` or `execution_aborted`), and exactly one whenever the conversation store
 * accepted the terminal write. An execution with no terminal never forms a round.
 */
export type ExecutionPartialRunSummary = Pick<
  ExecutionRunSummary,
  'time_to_last_token' | 'trace_id' | 'configuration_overrides'
> & {
  /** Model usage; absent when the run failed before the model provider was resolved. */
  model_usage?: RoundModelUsageStats;
  /** Time to first token, in ms, when known. */
  time_to_first_token?: number;
};

/** A run that ended in an error. */
export interface ExecutionFailedEventData extends ExecutionPartialRunSummary {
  /** The serialized error, identical to what the client received. */
  error: SerializedExecutionError;
}
export type ExecutionFailedEvent = BaseTimelineEvent<
  TimelineEventType.executionFailed,
  ExecutionFailedEventData
>;

/** A run that was stopped before it completed. */
export type ExecutionAbortedEventData = ExecutionPartialRunSummary & {
  /** Where the abort came from and who asked for it, when known. */
  aborted_by?: ExecutionAbortReason;
};
export type ExecutionAbortedEvent = BaseTimelineEvent<
  TimelineEventType.executionAborted,
  ExecutionAbortedEventData
>;

/** What triggered an attachment mutation. */
export type AttachmentEventSource =
  | 'workflow'
  | 'http_api'
  | 'server_api'
  | 'chat_input'
  | 'execution';

/** Format of attachment events written since attachment events became the agent's source of truth. */
export const ATTACHMENT_EVENT_FORMAT = 2 as const;

/** Fields every attachment event's data may carry. */
interface AttachmentEventCommonData {
  attachment_id: string;
  attachment_type: string;
  source: AttachmentEventSource;
  /** Tool call that made the change, for `source: 'execution'` changes made by a tool. */
  tool_call_id?: string;
  /** The attachment is hidden: agent-visible, filtered out by the UI and workflow triggers. */
  hidden?: boolean;
  /**
   * Absent on events written before this format. An unmarked event is only rendered to the agent
   * when it is a standalone out-of-execution event; legacy refs cover the others.
   */
  format?: typeof ATTACHMENT_EVENT_FORMAT;
}

/** An attachment was created in the conversation. */
export interface AttachmentAddedEventData extends AttachmentEventCommonData {
  /** Always 1 today; kept so consumers never special-case the first version. */
  current_version: number;
  /** When true, the UI should render the attachment automatically on open. */
  render_inline: boolean;
  /** The attachment's description when the event was created. */
  description?: string;
}
export type AttachmentAddedEvent = BaseTimelineEvent<
  TimelineEventType.attachmentAdded,
  AttachmentAddedEventData
>;

/** An attachment received a new content version. */
export interface AttachmentUpdatedEventData extends AttachmentEventCommonData {
  previous_version: number;
  current_version: number;
  render_inline: boolean;
  /** The attachment's description when the event was created. */
  description?: string;
}
export type AttachmentUpdatedEvent = BaseTimelineEvent<
  TimelineEventType.attachmentUpdated,
  AttachmentUpdatedEventData
>;

/** An attachment was soft- or hard-deleted. */
export interface AttachmentDeletedEventData extends AttachmentEventCommonData {
  hard_delete: boolean;
}
export type AttachmentDeletedEvent = BaseTimelineEvent<
  TimelineEventType.attachmentDeleted,
  AttachmentDeletedEventData
>;

/** A soft-deleted attachment became active again; its version is unchanged. */
export interface AttachmentRestoredEventData extends AttachmentEventCommonData {
  current_version: number;
  /** The attachment's description when the event was created. */
  description?: string;
}
export type AttachmentRestoredEvent = BaseTimelineEvent<
  TimelineEventType.attachmentRestored,
  AttachmentRestoredEventData
>;

export type AttachmentTimelineEvent =
  | AttachmentAddedEvent
  | AttachmentUpdatedEvent
  | AttachmentDeletedEvent
  | AttachmentRestoredEvent;

const ATTACHMENT_EVENT_TYPES: ReadonlySet<string> = new Set([
  TimelineEventType.attachmentAdded,
  TimelineEventType.attachmentUpdated,
  TimelineEventType.attachmentDeleted,
  TimelineEventType.attachmentRestored,
]);

export const isAttachmentEvent = (event: { type: string }): event is AttachmentTimelineEvent =>
  ATTACHMENT_EVENT_TYPES.has(event.type);

/** True for attachment events written in the current format (see {@link ATTACHMENT_EVENT_FORMAT}). */
export const isCurrentFormatAttachmentEvent = (event: AttachmentTimelineEvent): boolean =>
  event.data.format === ATTACHMENT_EVENT_FORMAT;

/**
 * The agent loaded a skill. Written for every load, also of a skill without tools: the events are
 * the record of the skills a conversation has loaded. The skill's tools are not stored: they are
 * derived from the skill as it is when the prompt is built.
 */
export interface SkillLoadedEventData {
  skill_id: string;
  /** The tool call that loaded the skill: `load_skill`, or a read of its SKILL.md. */
  tool_call_id: string;
}
export type SkillLoadedEvent = BaseTimelineEvent<
  TimelineEventType.skillLoaded,
  SkillLoadedEventData
>;

export const isSkillLoadedEvent = (event: { type: string }): event is SkillLoadedEvent =>
  event.type === TimelineEventType.skillLoaded;

/**
 * The events a run renders to the agent as a notice, with the definitions of the dynamic tools
 * they make available: attachment changes and skill loads.
 */
export type NoticeTimelineEvent = AttachmentTimelineEvent | SkillLoadedEvent;

export const isNoticeEvent = (event: { type: string }): event is NoticeTimelineEvent =>
  isAttachmentEvent(event) || isSkillLoadedEvent(event);

/**
 * Lifecycle bookkeeping written only by the conversation client. Built in (custom types may not
 * reuse the names, the add-events API rejects them) but not timeline events: the round fold, the
 * agent context and the default timeline exclude them by class, whatever their `execution_id`.
 */
export enum ConversationActivityEventType {
  conversationCreated = 'conversation_created',
  titleUpdated = 'title_updated',
  metadataUpdated = 'metadata_updated',
  participantsAdded = 'participants_added',
  participantsRemoved = 'participants_removed',
  visibilityUpdated = 'visibility_updated',
}

export interface ConversationCreatedActivityEventData {
  agent_id: string;
  access_mode: ConversationAccessControlMode;
  template_id?: string;
  /** Set when created as a persistent sub-agent child. */
  parent_conversation_id?: string;
}
export type ConversationCreatedActivityEvent = ConversationEvent<
  ConversationActivityEventType.conversationCreated,
  ConversationCreatedActivityEventData
>;

/** The `actor` says who: a user renaming, or the agent when the runtime generated the title. */
export interface TitleUpdatedEventData {
  previous_title: string;
  title: string;
}
export type TitleUpdatedEvent = ConversationEvent<
  ConversationActivityEventType.titleUpdated,
  TitleUpdatedEventData
>;

/** Values are not recorded, only the keys that were added, changed or removed. */
export interface MetadataUpdatedEventData {
  changed_fields: string[];
  template_id?: string;
  template_version?: number;
}
export type MetadataUpdatedEvent = ConversationEvent<
  ConversationActivityEventType.metadataUpdated,
  MetadataUpdatedEventData
>;

/** An access-control entry as recorded on activity events: the principal and its role. */
export type ConversationParticipant = ConversationAccessControlEntryInput;

export interface ParticipantsAddedEventData {
  participants: ConversationParticipant[];
}
export type ParticipantsAddedEvent = ConversationEvent<
  ConversationActivityEventType.participantsAdded,
  ParticipantsAddedEventData
>;

export interface ParticipantsRemovedEventData {
  participants: ConversationParticipant[];
}
export type ParticipantsRemovedEvent = ConversationEvent<
  ConversationActivityEventType.participantsRemoved,
  ParticipantsRemovedEventData
>;

export interface VisibilityUpdatedEventData {
  previous_access_mode: ConversationAccessControlMode;
  access_mode: ConversationAccessControlMode;
}
export type VisibilityUpdatedEvent = ConversationEvent<
  ConversationActivityEventType.visibilityUpdated,
  VisibilityUpdatedEventData
>;

/**
 * What the activity log lists: the lifecycle events above plus the attachment events, which are
 * also timeline events. Activity and timeline overlap on attachments, so consumers that want one
 * without the other select by predicate (`isTimelineEvent`, `isCustomConversationEvent`) or
 * combine them, rather than treating the two as a partition.
 */
export type ActivityEvent =
  | ConversationCreatedActivityEvent
  | TitleUpdatedEvent
  | MetadataUpdatedEvent
  | ParticipantsAddedEvent
  | ParticipantsRemovedEvent
  | VisibilityUpdatedEvent
  | AttachmentTimelineEvent;

const ACTIVITY_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.values(ConversationActivityEventType)
);

export const isActivityEvent = (event: { type: string }): event is ActivityEvent =>
  ACTIVITY_EVENT_TYPES.has(event.type) || isAttachmentEvent(event);

const EXECUTION_TERMINAL_EVENT_TYPES: ReadonlySet<string> = new Set([
  TimelineEventType.executionTerminated,
  TimelineEventType.executionFailed,
  TimelineEventType.executionAborted,
]);

/** The three events that end an execution: with an outcome, with an error, or by cancellation. */
export type ExecutionTerminalEvent =
  | ExecutionTerminatedEvent
  | ExecutionFailedEvent
  | ExecutionAbortedEvent;

/** True for any of the three events that end an execution. */
export const isExecutionTerminalEvent = (event: {
  type: string;
}): event is ExecutionTerminalEvent => EXECUTION_TERMINAL_EVENT_TYPES.has(event.type);

/**
 * Ids of the `execution_terminated` (`prompt_requested`) events some `prompt_response` answers.
 * Raw events only: the folded context timeline carries no `prompt_response`.
 */
export const answeredPromptRequestIds = (events: ReadonlyArray<ConversationEvent>): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.type === TimelineEventType.promptResponse) {
      ids.add((event as PromptResponseEvent).data.prompt_requested_event_id);
    }
  }
  return ids;
};

/** The last terminal event of any kind, by array position. */
export const lastExecutionTerminal = (
  events: ReadonlyArray<ConversationEvent>
): ExecutionTerminalEvent | undefined => {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (isExecutionTerminalEvent(event)) {
      return event;
    }
  }
  return undefined;
};

/**
 * The pause the next input must answer, or undefined. The single definition of "paused": the
 * last terminal is an `execution_terminated` with a `prompt_requested` outcome that no
 * `prompt_response` answers. On the folded context timeline the join is always empty, so this
 * reduces to "the last terminal is a pause".
 */
export const pendingPromptRequest = (
  events: ReadonlyArray<ConversationEvent>
): ExecutionTerminatedEvent | undefined => {
  const terminal = lastExecutionTerminal(events);
  if (!terminal || terminal.type !== TimelineEventType.executionTerminated) {
    return undefined;
  }
  if (terminal.data.outcome.type !== 'prompt_requested') {
    return undefined;
  }
  return answeredPromptRequestIds(events).has(terminal.id) ? undefined : terminal;
};

/** How an interrupted execution ended, from its terminal event. */
export const interruptionOfTerminal = (
  terminal: ExecutionFailedEvent | ExecutionAbortedEvent
): ExecutionInterruption =>
  terminal.type === TimelineEventType.executionFailed
    ? { type: 'failed', error: terminal.data.error }
    : {
        type: 'aborted',
        ...(terminal.data.aborted_by ? { aborted_by: terminal.data.aborted_by } : {}),
      };

/** The discriminated union of all stored timeline events. */
export type TimelineEvent =
  | UserMessageEvent
  | AgentMessageEvent
  | PromptResponseEvent
  | ExecutionStartedEvent
  | ExecutionStepEvent
  | ExecutionTerminatedEvent
  | ExecutionFailedEvent
  | ExecutionAbortedEvent
  | AttachmentAddedEvent
  | AttachmentUpdatedEvent
  | AttachmentDeletedEvent
  | AttachmentRestoredEvent
  | SkillLoadedEvent
  | ThreadStartedEvent
  | ThreadCreatedEvent;

/** A timeline event as supplied by a caller, before the server assigns id/created_at/actor. */
export type TimelineEventInput =
  | BaseTimelineEventInput<TimelineEventType.userMessage, UserMessageEventData>
  | BaseTimelineEventInput<TimelineEventType.agentMessage, UserMessageEventData>
  | BaseTimelineEventInput<TimelineEventType.promptResponse, PromptResponseEventData>
  | BaseTimelineEventInput<TimelineEventType.executionStarted, ExecutionStartedEventData>
  | BaseTimelineEventInput<TimelineEventType.executionStep, ExecutionStepEventData>
  | BaseTimelineEventInput<TimelineEventType.executionTerminated, ExecutionTerminatedEventData>
  | BaseTimelineEventInput<TimelineEventType.executionFailed, ExecutionFailedEventData>
  | BaseTimelineEventInput<TimelineEventType.executionAborted, ExecutionAbortedEventData>
  | BaseTimelineEventInput<TimelineEventType.attachmentAdded, AttachmentAddedEventData>
  | BaseTimelineEventInput<TimelineEventType.attachmentUpdated, AttachmentUpdatedEventData>
  | BaseTimelineEventInput<TimelineEventType.attachmentDeleted, AttachmentDeletedEventData>
  | BaseTimelineEventInput<TimelineEventType.attachmentRestored, AttachmentRestoredEventData>
  | BaseTimelineEventInput<TimelineEventType.skillLoaded, SkillLoadedEventData>
  | BaseTimelineEventInput<TimelineEventType.threadStarted, ThreadStartedEventData>
  | BaseTimelineEventInput<TimelineEventType.threadCreated, ThreadCreatedEventData>;

/**
 * The run lock held on a conversation while an execution is active.
 */
export interface ActiveExecution {
  /** The execution record holding the lock; never written on events. */
  execution_id: string;
  /** The timeline id the holder writes its events under (see `timelineExecutionId`); steers are stamped with it. */
  timeline_execution_id?: string;
}

/**
 * The delimiter used in round-derived event ids (e.g. `${roundId}::user_message`).
 * A registered event `type` must not contain this character — it would produce ids
 * indistinguishable from round-derived ones and get silently dropped or overwritten.
 */
export const CONVERSATION_EVENT_ID_DELIMITER = '::' as const;

/**
 * Suffixes used to build the ids of every round-derived timeline event.
 */
export const ROUND_DERIVED_EVENT_ID_SUFFIXES = {
  userMessage: '::user_message',
  executionStarted: '::execution_started',
  executionTerminated: '::execution_terminated',
  executionFailed: '::execution_failed',
  executionAborted: '::execution_aborted',
  execution: '::execution',
  stepPrefix: '::step::',
  promptResponse: '::prompt_response',
} as const;

/** ID of the `user_message` event derived from a round. */
export const roundUserMessageEventId = (roundId: string): string =>
  `${roundId}${ROUND_DERIVED_EVENT_ID_SUFFIXES.userMessage}`;

/** ID for a step event. */
export const roundStepEventId = (roundId: string, sequence: number): string =>
  `${roundId}${ROUND_DERIVED_EVENT_ID_SUFFIXES.stepPrefix}${sequence}`;

/** Builds an execution id for a resume appended to a round without rewriting its initial run. */
export const resumeExecutionId = (roundId: string, executionIndex: number): string =>
  `${roundId}${ROUND_DERIVED_EVENT_ID_SUFFIXES.execution}::${executionIndex}`;

/**
 * The timeline `execution_id` of a round's execution: the initial run (index 0) or a resume.
 * Every persisted `execution_id` uses this form, so events written outside the round fold
 * (activity attributed to an agent run) must stamp this rather than the execution record id.
 */
export const timelineExecutionId = (roundId: string, executionIndex: number): string =>
  executionIndex === 0
    ? `${roundId}${ROUND_DERIVED_EVENT_ID_SUFFIXES.execution}`
    : resumeExecutionId(roundId, executionIndex);

/** Parses initial and resume execution ids, returning undefined for unrelated ids. */
export const parseExecutionId = (id: string): { roundId: string; index: number } | undefined => {
  const match = id.match(/^(.*)::execution(?:::(\d+))?$/);
  if (!match) {
    return undefined;
  }
  return { roundId: match[1], index: Number(match[2] ?? 0) };
};

/** The `execution_terminated` event id for an execution index (0 = the initial run). */
export const executionTerminatedEventId = (roundId: string, executionIndex: number): string =>
  executionIndex === 0
    ? `${roundId}${ROUND_DERIVED_EVENT_ID_SUFFIXES.executionTerminated}`
    : `${resumeExecutionId(roundId, executionIndex)}${
        ROUND_DERIVED_EVENT_ID_SUFFIXES.executionTerminated
      }`;

/**
 * ID for a step event of any execution. Step ids are not uniform: the initial run numbers steps
 * off the round id, a resume numbers them off its own execution id.
 */
export const executionStepEventId = (
  roundId: string,
  executionIndex: number,
  sequence: number
): string =>
  executionIndex === 0
    ? roundStepEventId(roundId, sequence)
    : `${resumeExecutionId(roundId, executionIndex)}${
        ROUND_DERIVED_EVENT_ID_SUFFIXES.stepPrefix
      }${sequence}`;

/**
 * Type names that are not covered by a `TimelineEventType` member but would still
 * produce ids colliding with round-derived ones.
 */
export const RESERVED_CONVERSATION_EVENT_TYPES = ['execution', 'step'] as const;
export type ReservedConversationEventType = (typeof RESERVED_CONVERSATION_EVENT_TYPES)[number];

export type BuiltInConversationEventType = TimelineEventType | ConversationActivityEventType;

/**
 * The built-in event type names: the timeline events and the activity events. Derived from the
 * enums rather than written out, so it cannot drift: adding a member to either enum adds it
 * here. A custom event type may not reuse one of these names.
 */
export const BUILT_IN_CONVERSATION_EVENT_TYPES: readonly BuiltInConversationEventType[] = [
  ...Object.values(TimelineEventType),
  ...Object.values(ConversationActivityEventType),
];

/** True when `type` is one of the built-in event type names (timeline or activity). */
export const isBuiltInConversationEventType = (
  type: string
): type is BuiltInConversationEventType =>
  (BUILT_IN_CONVERSATION_EVENT_TYPES as readonly string[]).includes(type);

const TIMELINE_EVENT_TYPES: ReadonlySet<string> = new Set(Object.values(TimelineEventType));

/** The class the round fold and the default timeline consume. */
export const isTimelineEvent = (event: ConversationEvent): event is TimelineEvent =>
  TIMELINE_EVENT_TYPES.has(event.type);

/** A registered (non built-in) event. */
export const isCustomConversationEvent = (event: { type: string }): boolean =>
  !isBuiltInConversationEventType(event.type);

/**
 * Union of the string values of all built-in event types.
 * Uses template-literal distribution so that `'user_message' extends BuiltInConversationEventTypeValue`
 * evaluates to `true` — plain string literals do not extend string enum types in TypeScript's
 * type system even when the runtime values match.
 */
type BuiltInConversationEventTypeValue =
  | `${TimelineEventType}`
  | `${ConversationActivityEventType}`;

/**
 * Compile-time guard that rejects a type string if it contains the id delimiter, is reserved, or
 * is a built-in event type (timeline or activity).
 *
 * Only effective when `T` is inferred as a literal — a `string`-typed variable slips through.
 * Always pair with the runtime checks in the registry.
 */
export type ValidConversationEventType<T extends string> =
  T extends `${string}${typeof CONVERSATION_EVENT_ID_DELIMITER}${string}`
    ? never
    : T extends ReservedConversationEventType
      ? never
      : T extends BuiltInConversationEventTypeValue
        ? never
        : T;

/**
 * Validates a conversation event type name at runtime, throwing a descriptive error if invalid.
 * Enforces the same three naming rules as the server-side registry:
 *   1. May not contain the id delimiter (`::`)
 *   2. May not be a reserved type (`execution`, `step`)
 *   3. May not shadow a built-in event type (timeline or activity)
 *
 * Pair with the compile-time {@link ValidConversationEventType} guard for full coverage.
 */
export const assertValidConversationEventType = (type: string): void => {
  if (type.includes(CONVERSATION_EVENT_ID_DELIMITER)) {
    throw new Error(
      `Conversation event type "${type}" must not contain "${CONVERSATION_EVENT_ID_DELIMITER}"`
    );
  }
  if ((RESERVED_CONVERSATION_EVENT_TYPES as readonly string[]).includes(type)) {
    throw new Error(`Conversation event type "${type}" is reserved and cannot be registered`);
  }
  if (isBuiltInConversationEventType(type)) {
    throw new Error(
      `Conversation event type "${type}" is a built-in event type and cannot be registered`
    );
  }
};

/** Input event for adding to a conversation. Server assigns id, created_at, and actor. */
export interface ConversationAddEventInput {
  type: string;
  data: Record<string, unknown>;
}
