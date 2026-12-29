/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import type { Thread } from '@kbn/agent-builder-common';
import type { ListThreadsResponse } from '../../../../common/http_api/conversations';
import { queryKeys } from '../../query_keys';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useIsThreadsEnabled } from './use_is_threads_enabled';

const POLL_INTERVAL_MS = 5_000;
const PENDING_TITLE_POLL_WINDOW_MS = 5 * 60 * 1000;

const isAccessOrNotFoundError = (httpError: IHttpFetchError | null): boolean => {
  const status = httpError?.response?.status;
  return status === 403 || status === 404;
};

const indexThreadSummaries = ({ results }: ListThreadsResponse): ReadonlyMap<string, Thread> =>
  new Map(results.map((summary) => [summary.id, summary]));

const hasPendingTitle = (summaries?: ReadonlyMap<string, Thread>): boolean => {
  if (!summaries) {
    return false;
  }
  const now = Date.now();
  for (const summary of summaries.values()) {
    if ((summary.message_count ?? 0) > 0 && !summary.title.trim()) {
      const updatedAt = Date.parse(summary.updated_at);
      if (!Number.isNaN(updatedAt) && now - updatedAt < PENDING_TITLE_POLL_WINDOW_MS) {
        return true;
      }
    }
  }
  return false;
};

export interface UseThreadSummariesParams {
  parentConversationId?: string;
  enabled?: boolean;
  isSharedConversation?: boolean;
}

export interface UseThreadSummariesResult {
  summariesById?: ReadonlyMap<string, Thread>;
  isLoading: boolean;
}

export const useThreadSummaries = ({
  parentConversationId,
  enabled = true,
  isSharedConversation = false,
}: UseThreadSummariesParams): UseThreadSummariesResult => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const { conversationsService } = useAgentBuilderServices();

  const { data: summariesById, isInitialLoading } = useQuery<
    ListThreadsResponse,
    IHttpFetchError,
    ReadonlyMap<string, Thread>
  >({
    queryKey: queryKeys.conversations.threads(parentConversationId ?? ''),
    enabled: isThreadsEnabled && enabled && Boolean(parentConversationId),
    queryFn: () => {
      if (!parentConversationId) {
        return Promise.reject(new Error('Invalid parent conversation id'));
      }
      return conversationsService.listThreads({ parentConversationId });
    },
    select: indexThreadSummaries,
    retry: (failureCount, httpError) =>
      isAccessOrNotFoundError(httpError) ? false : failureCount < 3,
    refetchInterval: (data, query) => {
      if (isAccessOrNotFoundError(query.state.error)) {
        return false;
      }
      return isSharedConversation || hasPendingTitle(data) ? POLL_INTERVAL_MS : false;
    },
    refetchIntervalInBackground: false,
  });

  return { summariesById, isLoading: isInitialLoading };
};
