/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana, useToasts } from '../../../common/lib/kibana';
import * as i18n from './translations';

const LIST_CONVERSATIONS_URL = '/api/agent_builder/conversations';
const SEARCH_CONVERSATIONS_URL = '/internal/agent_builder/conversations/_search';

export interface FoundChatAttachmentSummary {
  id: string;
  type: string;
}

export interface FoundChatConversation {
  id: string;
  title?: string;
  agent_id?: string;
  template_id?: string;
  updated_at?: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
  attachments?: FoundChatAttachmentSummary[];
}

export interface FindChatsResponse {
  results: FoundChatConversation[];
  pagination?: {
    total: number;
    page: number;
    per_page: number;
  };
}

export interface UseFindChatsArgs {
  query: string;
  /** Zero-based page index, matching `EuiTablePagination`. */
  page: number;
  perPage: number;
}

export interface UseFindChatsResult {
  items: FoundChatConversation[];
  total: number;
  pageCount: number;
  isLoading: boolean;
}

const EMPTY_RESPONSE: FindChatsResponse = {
  results: [],
  pagination: {
    total: 0,
    page: 1,
    per_page: 0,
  },
};

/**
 * Lists or searches Agent Builder conversations for the Attach Chat modal.
 */
export const useFindChats = ({ query, page, perPage }: UseFindChatsArgs): UseFindChatsResult => {
  const {
    services: { http },
  } = useKibana();
  const toasts = useToasts();
  const trimmedQuery = query.trim();

  const { data, isLoading } = useQuery<FindChatsResponse, Error>(
    ['cases', 'attach-chat', { query: trimmedQuery, page, perPage }],
    () =>
      trimmedQuery.length > 0
        ? http.get<FindChatsResponse>(SEARCH_CONVERSATIONS_URL, {
            query: {
              query: trimmedQuery,
              page: page + 1,
              per_page: perPage,
            },
          })
        : http.get<FindChatsResponse>(LIST_CONVERSATIONS_URL, {
            query: {
              page: page + 1,
              per_page: perPage,
              sort_order: 'desc',
            },
          }),
    {
      keepPreviousData: true,
      onError: (error) => {
        toasts.addError(error, { title: i18n.ATTACH_FETCH_ERROR_TITLE });
      },
    }
  );

  const response = data ?? EMPTY_RESPONSE;
  const total = response.pagination?.total ?? response.results.length;
  return {
    items: response.results ?? [],
    total,
    pageCount: Math.max(1, Math.ceil(total / perPage)),
    isLoading,
  };
};
