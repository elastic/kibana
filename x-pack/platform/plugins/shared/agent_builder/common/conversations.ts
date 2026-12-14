/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Conversation } from '@kbn/agent-builder-common';

export type ConversationCreateRequest = Omit<
  Conversation,
  'id' | 'created_at' | 'updated_at' | 'user'
> & {
  id?: string;
};

export interface ConversationListOptions {
  agentId?: string;
  page?: number;
  perPage?: number;
  sortOrder?: 'asc' | 'desc';
  pinned?: boolean;
}

/**
 * Options the `_search` HTTP route accepts. `query` matches the title. `filter` is a KQL
 * expression over the conversation search fields, including `template_id` and `metadata.<key>`.
 */
export interface ConversationSearchRequestOptions {
  query?: string;
  filter?: string;
  agentId?: string;
  page?: number;
  perPage?: number;
}

export interface ConversationGetOptions {
  conversationId: string;
}

export interface ConversationDeleteOptions {
  conversationId: string;
}
