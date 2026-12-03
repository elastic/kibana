/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RECALL_AI_INDEX_PREFIX,
  type RecallJsonResponse,
  type RecallRequest,
  type RecallResult,
} from '@kbn/context-engine-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import { parseRecallInclude, type RecallAiIndexSelector } from './include';

const RECALL_PATH = '/_context_engine/_recall';

export interface RecallContext {
  /** Lists AI indices as the caller, so only the ones the caller can read are recalled from. */
  readonly aiIndexDataReadService: Pick<AiIndexDataReadServiceApi, 'list'>;
  readonly spaceId: string;
}

export interface CreateRecallServiceParams {
  /** Calls the Elasticsearch recall API. It must be the internal user's client. */
  readonly esClient: ElasticsearchClient;
  readonly getNow?: () => number;
}

export interface RecallService {
  recall(context: RecallContext, request: RecallRequest): Promise<RecallJsonResponse>;
}

interface EsRecallResponse {
  took: number;
  results: RecallResult[];
}

const listReadableAiIndexIds = async (
  { aiIndexDataReadService }: RecallContext,
  selector: RecallAiIndexSelector
): Promise<string[]> => {
  switch (selector.kind) {
    case 'none':
      return [];
    case 'all':
      return (await aiIndexDataReadService.list()).map(({ id }) => id);
    case 'ids':
      return (await aiIndexDataReadService.list([...selector.ids])).map(({ id }) => id);
    default: {
      const exhaustive: never = selector;
      throw new Error(`Unknown AI index selector: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const createRecallService = ({
  esClient,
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

    const aiIndexIds = await listReadableAiIndexIds(context, parsed.include.aiIndices);
    const include = [
      ...(parsed.include.sessionMemory ? ['session_memory'] : []),
      ...(parsed.include.sessionEvents ? ['session_events'] : []),
      ...aiIndexIds.map((id) => `${RECALL_AI_INDEX_PREFIX}${id}`),
    ];
    if (include.length === 0) {
      return { results: [], took_ms: Math.max(0, getNow() - startedAt) };
    }

    const { results } = await esClient.transport.request<EsRecallResponse>({
      method: 'POST',
      path: RECALL_PATH,
      body: {
        space: context.spaceId,
        user_id: userId,
        query,
        include,
        ...(request.session_ids !== undefined ? { session_ids: request.session_ids } : {}),
        ...(request.token_budget !== undefined ? { token_budget: request.token_budget } : {}),
      },
    });
    return { results, took_ms: Math.max(0, getNow() - startedAt) };
  },
});
