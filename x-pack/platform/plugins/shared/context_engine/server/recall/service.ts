/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_RECALL_TOKEN_BUDGET,
  MAX_RECALL_TOKEN_BUDGET,
  MIN_RECALL_TOKEN_BUDGET,
  RECALL_AI_INDEX_PREFIX,
  type AiIndexRecallResult,
  type RecallFormat,
  type RecallJsonResponse,
  type RecallRequest,
  type RecallResponse,
  type RecallResult,
  type RecallYamlResponse,
  type SessionEventRecallResult,
  type SessionMemoryRecallResult,
} from '@kbn/context-engine-common';
import type {
  AiIndexDataReadServiceApi,
  AiIndexSearchResult,
  SearchAiIndicesRequest,
} from '../ai_indices/data_read_service';
import type { SessionEventSearchResult, SessionEventsService } from '../session_events/types';
import type { SessionMemory, SessionMemoryService } from '../session_memory/types';
import { formatRecallResultsAsYaml } from './format';
import {
  parseRecallInclude,
  type ParsedRecallInclude,
  type RecallAiIndexSelector,
} from './include';
import type { RecallReranker } from './reranker';
import { packResultsToTokenBudget } from './token_budget';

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

/** A recall request whose target user is already resolved. */
export type ResolvedRecallRequest = RecallRequest & { user_id: string };

export interface RecallService {
  recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format?: 'json' }
  ): Promise<RecallJsonResponse>;
  recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format: 'yaml' }
  ): Promise<RecallYamlResponse>;
  recall(context: RecallContext, request: ResolvedRecallRequest): Promise<RecallResponse>;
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
}: SessionMemory): SessionMemoryRecallResult => ({
  id,
  session_id: sessionId,
  source: 'session_memory',
  date: revisedAt,
  content,
  ...(Object.keys(attributes).length > 0 ? { attributes: { ...attributes } } : {}),
});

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
}: CreateRecallServiceParams): RecallService => {
  function recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format?: 'json' }
  ): Promise<RecallJsonResponse>;
  function recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format: 'yaml' }
  ): Promise<RecallYamlResponse>;
  function recall(context: RecallContext, request: ResolvedRecallRequest): Promise<RecallResponse>;
  async function recall(
    context: RecallContext,
    request: ResolvedRecallRequest
  ): Promise<RecallResponse> {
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
    const tokenBudget = request.token_budget ?? DEFAULT_RECALL_TOKEN_BUDGET;
    if (
      !Number.isInteger(tokenBudget) ||
      tokenBudget < MIN_RECALL_TOKEN_BUDGET ||
      tokenBudget > MAX_RECALL_TOKEN_BUDGET
    ) {
      throw new Error(
        `Recall token_budget must be an integer between ${MIN_RECALL_TOKEN_BUDGET} and ${MAX_RECALL_TOKEN_BUDGET}`
      );
    }
    const format: RecallFormat = request.format ?? 'json';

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
    const reranked = await reranker.rerank({ query, candidates });
    const results = packResultsToTokenBudget(reranked, tokenBudget, format);
    switch (format) {
      case 'json':
        return { results, took_ms: Math.max(0, getNow() - startedAt) };
      case 'yaml':
        return {
          context: formatRecallResultsAsYaml(results),
          took_ms: Math.max(0, getNow() - startedAt),
        };
      default: {
        const exhaustive: never = format;
        throw new Error(`Unknown recall format: ${String(exhaustive)}`);
      }
    }
  }

  return { recall };
};
