/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RECALL_AI_INDEX_PREFIX } from '../../common/constants';
import type {
  AiIndexRecallResult,
  RecallJsonResponse,
  RecallRequest,
  SessionEventRecallResult,
  SessionMemoryRecallResult,
} from '../../common/http_api/recall';
import type {
  AiIndexDataReadServiceApi,
  AiIndexSearchResult,
  SearchAiIndicesRequest,
} from '../ai_indices/data_read_service';
import type { SessionEventSearchResult, SessionEventsService } from '../session_events/types';
import type { SessionMemory, SessionMemoryService } from '../session_memory/types';
import { parseRecallInclude, type RecallAiIndexSelector } from './include';

export interface RecallContext {
  readonly aiIndexDataReadService: Pick<AiIndexDataReadServiceApi, 'search'>;
  readonly spaceId: string;
}

export interface CreateRecallServiceParams {
  readonly sessionMemoryService: Pick<SessionMemoryService, 'search'>;
  readonly sessionEventsService: Pick<SessionEventsService, 'search'>;
  readonly getNow?: () => number;
}

export interface RecallService {
  recall(context: RecallContext, request: RecallRequest): Promise<RecallJsonResponse>;
}

const DEFAULT_RECALL_CANDIDATE_LIMIT = 100;

const searchSelectedAiIndices = async (
  { aiIndexDataReadService }: RecallContext,
  selector: RecallAiIndexSelector,
  { query, userId }: Pick<SearchAiIndicesRequest, 'query' | 'userId'>
): Promise<AiIndexSearchResult[]> => {
  switch (selector.kind) {
    case 'none':
      return [];
    case 'all':
      return aiIndexDataReadService.search({
        query,
        userId,
        size: DEFAULT_RECALL_CANDIDATE_LIMIT,
      });
    case 'ids':
      return aiIndexDataReadService.search({
        query,
        userId,
        aiIndexIds: selector.ids,
        size: DEFAULT_RECALL_CANDIDATE_LIMIT,
      });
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

    const sessionSearchScope = { space: context.spaceId, userId };
    const sessionSearchInput = {
      query,
      ...(request.session_ids !== undefined ? { sessionIds: request.session_ids } : {}),
      size: DEFAULT_RECALL_CANDIDATE_LIMIT,
    };

    const [aiIndexResults, sessionMemoryResults, sessionEventResults] = await Promise.all([
      searchSelectedAiIndices(context, parsed.include.aiIndices, { query, userId }),
      parsed.include.sessionMemory
        ? sessionMemoryService.search(sessionSearchScope, sessionSearchInput)
        : [],
      parsed.include.sessionEvents
        ? sessionEventsService.search(sessionSearchScope, sessionSearchInput)
        : [],
    ]);
    return {
      results: [
        ...aiIndexResults.map(toAiIndexRecallResult),
        ...sessionMemoryResults.map(toSessionMemoryRecallResult),
        ...sessionEventResults.map(toSessionEventRecallResult),
      ],
      took_ms: Math.max(0, getNow() - startedAt),
    };
  },
});
