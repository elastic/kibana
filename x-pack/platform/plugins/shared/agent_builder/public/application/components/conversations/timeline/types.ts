/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConversationEvent,
  UserMessageEvent,
  ExecutionTerminatedEvent,
  ExecutionFailedEvent,
  ExecutionAbortedEvent,
  ConversationRoundStep,
  ConversationRoundOrigin,
  AttachmentAddedEvent,
  AttachmentUpdatedEvent,
  AgentMessageEvent,
  ThreadCreatedEvent,
  ThreadStartedEvent,
} from '@kbn/agent-builder-common';
import type { PromptRequest } from '@kbn/agent-builder-common/agents';
import type {
  AttachmentVersionRef,
  VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import type { ConversationEventUIDefinition } from '@kbn/agent-builder-browser';
import type { ExecutionStreamingEventData } from '../../../../services/events';

export type AgentTurnStatus = 'running' | 'awaiting_prompt' | 'completed' | 'failed' | 'aborted';

/** The event that ends a run, whatever way it ended. */
export type TerminalEvent = ExecutionTerminatedEvent | ExecutionFailedEvent | ExecutionAbortedEvent;

export interface AgentTurnItem {
  kind: 'agentTurn';
  key: string;
  executionId?: string;
  triggerEventId?: string;
  status: AgentTurnStatus;
  startedAt: string;
  origin?: ConversationRoundOrigin;
  steps: ConversationRoundStep[];
  response?: { message: string };
  terminal?: TerminalEvent;
  pendingPrompts?: PromptRequest[];
  /** Highest version of every attachment referenced up to and including this turn's trigger. */
  attachmentRefs?: AttachmentVersionRef[];
  /** Legacy trigger refs, then the attachments the agent added or updated in this turn. */
  triggerAttachmentRefs?: AttachmentVersionRef[];
  /** True for the parent conversation's cut turn shown read-only above `thread_started`. */
  isParentReference?: boolean;
}

/** Status shown on standalone steer messages. */
export type SteerState = 'waiting' | 'before_pause';

export interface UserMessageItem {
  kind: 'userMessage';
  key: string;
  event: UserMessageEvent;
  isPending?: boolean;
  steerState?: SteerState;
  /** Legacy refs, then the refs of the attachments sent with the message. */
  attachmentRefs?: AttachmentVersionRef[];
}

/** A message another agent posted, such as a background sub-agent's report. */
export interface AgentMessageItem {
  kind: 'agentMessage';
  key: string;
  event: AgentMessageEvent;
}

/**
 * An attachment event the server flagged `render_inline`, before the grouping's caller has
 * checked that the attachment still exists and has a registered UI.
 */
export interface UnresolvedAttachmentItem {
  kind: 'attachment';
  key: string;
  event: AttachmentAddedEvent | AttachmentUpdatedEvent;
}

/** An inline attachment item that can draw: the record and version it points at are present. */
export interface AttachmentItem extends UnresolvedAttachmentItem {
  attachment: VersionedAttachment;
  version: number;
}

/**
 * An event of a type that is not built in, before the grouping's caller has checked that the type
 * has a registered UI.
 */
export interface UnresolvedCustomEventItem {
  kind: 'customEvent';
  key: string;
  event: ConversationEvent;
}

/** A custom event item that can draw: its type has a registered UI definition. */
export interface CustomEventItem extends UnresolvedCustomEventItem {
  definition: ConversationEventUIDefinition;
}

/** Where a thread's own history begins, after the events it copied from its parent. */
export interface ThreadStartedItem {
  kind: 'threadStarted';
  key: string;
  event: ThreadStartedEvent;
}

/** A thread started from this conversation, shown on the parent with a link to it. */
export interface ThreadCreatedItem {
  kind: 'threadCreated';
  key: string;
  event: ThreadCreatedEvent;
}

/** What the grouping emits. Attachment and custom event items still need resolving. */
export type GroupedItem =
  | UserMessageItem
  | AgentMessageItem
  | AgentTurnItem
  | ThreadStartedItem
  | ThreadCreatedItem
  | UnresolvedAttachmentItem
  | UnresolvedCustomEventItem;

/** What `Timeline` and the scroll anchor receive: every item here can draw. */
export type TimelineItem =
  | UserMessageItem
  | AgentMessageItem
  | AgentTurnItem
  | ThreadStartedItem
  | ThreadCreatedItem
  | AttachmentItem
  | CustomEventItem;

/** A timeline item that speaks for a participant, not for a run. */
export type UserEntry = UserMessageItem | AgentMessageItem;

/** One run, collected from its events before it becomes an {@link AgentTurnItem}. */
export interface ExecutionAccumulator {
  executionId: string;
  startedAt: string;
  triggerEventId?: string;
  steps: ConversationRoundStep[];
  terminal?: TerminalEvent;
  /** The half-written answer, while the run is still streaming. */
  streaming?: ExecutionStreamingEventData;
  attachmentRefs?: AttachmentVersionRef[];
  /** The attachments the turn's agent added or updated. */
  agentAttachmentRefs?: AttachmentVersionRef[];
  /** True for the parent conversation's cut turn shown read-only above `thread_started`. */
  isParentReference?: boolean;
}
