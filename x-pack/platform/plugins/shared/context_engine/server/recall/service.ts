/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RECALL_AI_INDEX_PREFIX,
  type AiIndexRecallResult,
  type RecallJsonResponse,
  type RecallRequest,
  type RecallResult,
  type SessionEventRecallResult,
  type SessionMemoryRecallResult,
} from '@kbn/context-engine-common';
import { SESSION_MEMORY_OCCURRED_AT_ATTRIBUTE } from '../../common/constants';
import { toIsoDate } from '../../common/validation';
import type {
  AiIndexDataReadServiceApi,
  AiIndexSearchResult,
  SearchAiIndicesRequest,
} from '../ai_indices/data_read_service';
import type { SessionEventSearchResult, SessionEventsService } from '../session_events/types';
import type { SessionMemory, SessionMemoryService } from '../session_memory/types';
import {
  parseRecallInclude,
  type ParsedRecallInclude,
  type RecallAiIndexSelector,
} from './include';
import type { RecallReranker } from './reranker';

export interface RecallContext {
  readonly aiIndexDataReadService: Pick<AiIndexDataReadServiceApi, 'search'>;
  readonly spaceId: string;
}

export interface CreateRecallServiceParams {
  readonly sessionMemoryService: Pick<SessionMemoryService, 'search'>;
  readonly sessionEventsService: Pick<SessionEventsService, 'search'>;
  readonly reranker: RecallReranker;
  readonly getNow?: () => number;
}

export interface RecallService {
  recall(context: RecallContext, request: RecallRequest): Promise<RecallJsonResponse>;
}

const RECALL_CANDIDATE_POOL_SIZE = 100;

const getCandidateLimits = ({
  sessionEvents,
  sessionMemory,
  aiIndices,
}: ParsedRecallInclude): { sessionEvents: number; sessionMemory: number; aiIndices: number } => {
  const hasAi = aiIndices.kind !== 'none';
  const totalWeight = (sessionEvents ? 1 : 0) + (sessionMemory ? 1 : 0) + (hasAi ? 2 : 0);
  if (totalWeight === 0) {
    return { sessionEvents: 0, sessionMemory: 0, aiIndices: 0 };
  }
  const sessionShare = Math.floor(RECALL_CANDIDATE_POOL_SIZE / totalWeight);
  const eventsLimit = sessionEvents ? sessionShare : 0;
  const memoryLimit = sessionMemory ? sessionShare : 0;
  return {
    sessionEvents: eventsLimit,
    sessionMemory: memoryLimit,
    aiIndices: hasAi ? RECALL_CANDIDATE_POOL_SIZE - eventsLimit - memoryLimit : 0,
  };
};

const searchSelectedAiIndices = async (
  { aiIndexDataReadService }: RecallContext,
  selector: RecallAiIndexSelector,
  { query, userId, size }: Pick<SearchAiIndicesRequest, 'query' | 'userId' | 'size'>
): Promise<AiIndexSearchResult[]> => {
  switch (selector.kind) {
    case 'none':
      return [];
    case 'all':
      return aiIndexDataReadService.search({ query, userId, size });
    case 'ids':
      return aiIndexDataReadService.search({ query, userId, aiIndexIds: selector.ids, size });
    default: {
      const exhaustive: never = selector;
      throw new Error(`Unknown AI index selector: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const toAiIndexRecallResult = ({
  id,
  aiIndexId,
  date,
  content,
  attributes,
}: AiIndexSearchResult): AiIndexRecallResult => ({
  id,
  source: `${RECALL_AI_INDEX_PREFIX}${aiIndexId}`,
  ...(date !== undefined ? { date } : {}),
  content,
  ...(attributes !== undefined ? { attributes } : {}),
});

const toSessionMemoryRecallResult = ({
  id,
  sessionId,
  revisedAt,
  content,
  attributes,
}: SessionMemory): SessionMemoryRecallResult => {
  const { [SESSION_MEMORY_OCCURRED_AT_ATTRIBUTE]: occurredAt, ...otherAttributes } = attributes;
  return {
    id,
    session_id: sessionId,
    source: 'session_memory',
    // When the memory happened, if it was saved with that, else when it was saved.
    date: (occurredAt !== undefined ? toIsoDate(occurredAt) : undefined) ?? revisedAt,
    content,
    ...(Object.keys(otherAttributes).length > 0 ? { attributes: otherAttributes } : {}),
  };
};

const toSessionEventRecallResult = ({
  id,
  sessionId,
  eventAt,
  role,
  content,
}: SessionEventSearchResult): SessionEventRecallResult => ({
  id,
  session_id: sessionId,
  source: 'session_events',
  date: eventAt,
  role,
  content,
});

export const createRecallService = ({
  sessionMemoryService,
  sessionEventsService,
  reranker,
  getNow = Date.now,
}: CreateRecallServiceParams): RecallService => ({
  recall: async (context, request) => {
    const startedAt = getNow();
    const { user_id: userId, query } = request;
    if (context.spaceId.trim() === '') {
      throw new Error('Recall requires a non-empty spaceId');
    }
    if (userId.trim() === '') {
      throw new Error('Recall requires a non-empty user_id');
    }
    if (query.trim() === '') {
      throw new Error('Recall requires a non-empty query');
    }
    const parsed = parseRecallInclude(request.include);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }

    const limits = getCandidateLimits(parsed.include);
    const sessionSearchScope = { space: context.spaceId, userId };
    const sessionSearchInput = {
      query,
      ...(request.session_ids !== undefined ? { sessionIds: request.session_ids } : {}),
    };

    const [aiIndexResults, sessionMemoryResults, sessionEventResults] = await Promise.all([
      searchSelectedAiIndices(context, parsed.include.aiIndices, {
        query,
        userId,
        size: limits.aiIndices,
      }),
      limits.sessionMemory > 0
        ? sessionMemoryService.search(sessionSearchScope, {
            ...sessionSearchInput,
            size: limits.sessionMemory,
          })
        : [],
      limits.sessionEvents > 0
        ? sessionEventsService.search(sessionSearchScope, {
            ...sessionSearchInput,
            size: limits.sessionEvents,
          })
        : [],
    ]);
    const candidates: RecallResult[] = [
      ...aiIndexResults.map(toAiIndexRecallResult),
      ...sessionMemoryResults.map(toSessionMemoryRecallResult),
      ...sessionEventResults.map(toSessionEventRecallResult),
    ];
    const results = await reranker.rerank({ query, candidates });
    return { results, took_ms: Math.max(0, getNow() - startedAt) };
  },
});
