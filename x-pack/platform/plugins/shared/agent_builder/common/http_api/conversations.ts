/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  UserMessageEvent,
  ConversationAccessControl,
  ConversationAccessControlEntryInput,
  ConversationAccessControlMode,
  ConversationAddEventInput,
  ConversationEvent,
  ConversationRoundStatus,
  ConversationWithPermissions,
  ConversationWithoutRoundsWithPermissions,
  UserIdAndName,
} from '@kbn/agent-builder-common';

export type {
  ConversationPermissions,
  ConversationWithPermissions,
  ConversationWithoutRoundsWithPermissions,
} from '@kbn/agent-builder-common';

export type GetConversationResponse = ConversationWithPermissions;

export type ListConversationsResponseItem = ConversationWithoutRoundsWithPermissions;

export interface ListConversationsResponse {
  pagination: {
    total: number;
    page: number;
    per_page: number;
  };
  results: ListConversationsResponseItem[];
}

export type SearchConversationsResponse = ListConversationsResponse;

export interface DeleteConversationResponse {
  success: boolean;
}

export interface RenameConversationResponse {
  id: string;
  title: string;
}

export interface MarkReadConversationResponse {
  id: string;
  read: boolean;
}

export interface MarkPinnedConversationResponse {
  id: string;
  pinned: boolean;
}

export type CreateConversationResponse = ConversationWithPermissions;

export interface SteerConversationRequestBody {
  message: string;
  /** Client-generated idempotency key. */
  event_id: string;
}

/** Returns the canonical stored event. */
export interface SteerConversationResponse {
  event: UserMessageEvent;
  /** Present and true when an earlier request already stored this `event_id`. */
  already_stored?: boolean;
}

export interface UpdateConversationAccessControlRequestBody {
  access_mode: ConversationAccessControlMode;
  entries: ConversationAccessControlEntryInput[];
}

export type UpdateConversationAccessControlResponse = ConversationAccessControl;

export interface AddConversationEventsRequestBody {
  events: ConversationAddEventInput[];
}

export interface AddConversationEventsResponse {
  events: ConversationEvent[];
}

export interface CreateThreadRequest {
  conversation_id?: string;
  cut_event_id?: string;
  title?: string;
}

export type CreateThreadResponse = ConversationWithPermissions;

/** What a parent shows of one of its threads. */
export interface ThreadSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  user: UserIdAndName;
  /** The events a bubble shows, not the thread's timeline: today only its first user message after `thread_started`. */
  events: ConversationEvent[];
  /** User messages and agent responses after `thread_started`. */
  message_count: number;
  status?: ConversationRoundStatus;
  read: boolean;
}

export interface ListThreadsResponse {
  results: ThreadSummary[];
}
