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
  includeThreads?: boolean;
}

/**
 * Options the `_search` HTTP route accepts, a subset of the server-side `ConversationSearchOptions`
 * from `@kbn/agent-builder-common`. Replace this with that type once the route supports `filter`
 * and `sort`.
 */
export interface ConversationSearchRequestOptions {
  query: string;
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
