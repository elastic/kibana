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

export interface RecallRerankSettings {
  readonly enabled: boolean;
  readonly inferenceId?: string;
}

export interface RecallContext {
  readonly aiIndexDataReadService: Pick<AiIndexDataReadServiceApi, 'search'>;
  readonly spaceId: string;
  readonly rerank: RecallRerankSettings;
}

export interface CreateRecallServiceParams {
  readonly sessionMemoryService: Pick<SessionMemoryService, 'search'>;
  readonly sessionEventsService: Pick<SessionEventsService, 'search'>;
  readonly reranker: RecallReranker;
  readonly getNow?: () => number;
}

export type ResolvedRecallRequest = RecallRequest & { user_id: string };

export interface RecallStoreCounts {
  readonly total: number;
  readonly sessionEvents: number;
  readonly sessionMemory: number;
  readonly aiIndex: number;
}

export interface RecallStats {
  readonly tokensReturned: number;
  readonly candidatesReranked: RecallStoreCounts;
  readonly resultsReturned: RecallStoreCounts;
}

export interface RecallServiceResult<TResponse extends RecallResponse = RecallResponse> {
  readonly response: TResponse;
  readonly stats: RecallStats;
}

export interface RecallService {
  recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format?: 'json' }
  ): Promise<RecallServiceResult<RecallJsonResponse>>;
  recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format: 'yaml' }
  ): Promise<RecallServiceResult<RecallYamlResponse>>;
  recall(
    context: RecallContext,
    request: ResolvedRecallRequest
  ): Promise<RecallServiceResult<RecallResponse>>;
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
  occurredAt,
}: SessionMemory): SessionMemoryRecallResult => ({
  id,
  session_id: sessionId,
  source: 'session_memory',
  date: occurredAt ?? revisedAt,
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

const RRF_RANK_CONSTANT = 60;

/** Merges ranked lists by reciprocal rank fusion; equal ranks keep the order of `lists`. */
const mergeByReciprocalRank = (lists: ReadonlyArray<readonly RecallResult[]>): RecallResult[] =>
  lists
    .flatMap((list) =>
      list.map((result, index) => ({ result, score: 1 / (RRF_RANK_CONSTANT + index + 1) }))
    )
    .sort((a, b) => b.score - a.score)
    .map(({ result }) => result);

const aiIndexBucket = (_result: AiIndexRecallResult) => 'aiIndex' as const;

const countRecallStores = (results: readonly RecallResult[]): RecallStoreCounts => {
  const counts = { sessionEvents: 0, sessionMemory: 0, aiIndex: 0 };
  for (const result of results) {
    switch (result.source) {
      case 'session_events':
        counts.sessionEvents += 1;
        break;
      case 'session_memory':
        counts.sessionMemory += 1;
        break;
      default:
        counts[aiIndexBucket(result)] += 1;
        break;
    }
  }
  return { total: results.length, ...counts };
};

export const createRecallService = ({
  sessionMemoryService,
  sessionEventsService,
  reranker,
  getNow = Date.now,
}: CreateRecallServiceParams): RecallService => {
  function recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format?: 'json' }
  ): Promise<RecallServiceResult<RecallJsonResponse>>;
  function recall(
    context: RecallContext,
    request: Omit<ResolvedRecallRequest, 'format'> & { format: 'yaml' }
  ): Promise<RecallServiceResult<RecallYamlResponse>>;
  function recall(
    context: RecallContext,
    request: ResolvedRecallRequest
  ): Promise<RecallServiceResult<RecallResponse>>;
  async function recall(
    context: RecallContext,
    request: ResolvedRecallRequest
  ): Promise<RecallServiceResult<RecallResponse>> {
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
    const candidateLists: RecallResult[][] = [
      aiIndexResults.map(toAiIndexRecallResult),
      sessionMemoryResults.map(toSessionMemoryRecallResult),
      sessionEventResults.map(toSessionEventRecallResult),
    ];
    const candidates = candidateLists.flat();
    const { enabled: rerankEnabled, inferenceId } = context.rerank;
    const reranked = rerankEnabled
      ? await reranker.rerank({
          query,
          candidates,
          ...(inferenceId !== undefined ? { inferenceId } : {}),
        })
      : mergeByReciprocalRank(candidateLists);
    const { results, estimatedTokens: tokensReturned } = packResultsToTokenBudget(
      reranked,
      tokenBudget,
      format
    );
    const stats: RecallStats = {
      tokensReturned,
      candidatesReranked: {
        total: candidates.length,
        sessionEvents: sessionEventResults.length,
        sessionMemory: sessionMemoryResults.length,
        aiIndex: aiIndexResults.length,
      },
      resultsReturned: countRecallStores(results),
    };
    switch (format) {
      case 'json':
        return {
          response: { results, took_ms: Math.max(0, getNow() - startedAt) },
          stats,
        };
      case 'yaml':
        return {
          response: {
            context: formatRecallResultsAsYaml(results),
            took_ms: Math.max(0, getNow() - startedAt),
          },
          stats,
        };
      default: {
        const exhaustive: never = format;
        throw new Error(`Unknown recall format: ${String(exhaustive)}`);
      }
    }
  }

  return { recall };
};
