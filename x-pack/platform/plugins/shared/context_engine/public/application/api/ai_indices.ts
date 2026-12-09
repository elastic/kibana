/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPath } from '@kbn/core-http-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import {
  AI_INDEX_API_VERSION,
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_BY_ID_PATH,
  AI_INDEX_DREAMING_PATH,
  AI_INDEX_DREAMING_RUN_PATH,
  AI_INDEX_FEEDBACK_ANALYSIS_PATH,
  AI_INDEX_PATH,
} from '../../../common/constants';
import type {
  AiIndexFeedbackAnalysis,
  AiIndexProperties,
  CreateAiIndexResponse,
  DeleteAiIndexResponse,
  GetAiIndexResponse,
  ListAiIndexResponse,
  PutAiIndexFeedbackAnalysisResponse,
  PutAiIndexResponse,
} from '../../../common/http_api/ai_indices';
import type {
  AiIndexDreamingConfig,
  GetAiIndexDreamingResponse,
  RunAiIndexDreamingResponse,
} from '../../../common/dreaming';
import type { AiIndexBudget } from '../../../common/dreaming_budget';

interface ListAiIndicesArgs {
  signal?: AbortSignal;
}

export const listAiIndices = (
  http: HttpStart,
  { signal }: ListAiIndicesArgs = {}
): Promise<ListAiIndexResponse> =>
  http.get<ListAiIndexResponse>(AI_INDEX_PATH, {
    version: AI_INDEX_API_VERSION,
    ...(signal ? { signal } : {}),
  });

interface GetAiIndexArgs {
  aiIndexId: string;
  signal?: AbortSignal;
}

/**
 * Fetches a single AI index by id.
 */
export const getAiIndex = (
  http: HttpStart,
  { aiIndexId, signal }: GetAiIndexArgs
): Promise<GetAiIndexResponse> =>
  http.get<GetAiIndexResponse>(buildPath(AI_INDEX_BY_ID_PATH, { aiIndexId }), {
    version: AI_INDEX_API_VERSION,
    ...(signal ? { signal } : {}),
  });

/** Fetches an AI index's dreaming config. */
export const getAiIndexDreaming = (
  http: HttpStart,
  { aiIndexId, signal }: GetAiIndexArgs
): Promise<GetAiIndexDreamingResponse> =>
  http.get<GetAiIndexDreamingResponse>(buildPath(AI_INDEX_DREAMING_PATH, { aiIndexId }), {
    version: AI_INDEX_INTERNAL_API_VERSION,
    ...(signal ? { signal } : {}),
  });

/**
 * Replaces an AI index's dreaming config, including on managed AI indices. With a `budget`, the
 * server overwrites the settings that tier presets.
 */
export const setAiIndexDreaming = (
  http: HttpStart,
  {
    aiIndexId,
    config,
    budget,
  }: {
    aiIndexId: string;
    config: AiIndexDreamingConfig;
    budget?: AiIndexBudget;
  }
): Promise<GetAiIndexDreamingResponse> =>
  http.put<GetAiIndexDreamingResponse>(buildPath(AI_INDEX_DREAMING_PATH, { aiIndexId }), {
    version: AI_INDEX_INTERNAL_API_VERSION,
    body: JSON.stringify(budget === undefined ? config : { ...config, budget }),
  });

/** Starts the dreaming workflows of an AI index on demand. */
export const runAiIndexDreaming = (
  http: HttpStart,
  { aiIndexId }: { aiIndexId: string }
): Promise<RunAiIndexDreamingResponse> =>
  http.post<RunAiIndexDreamingResponse>(buildPath(AI_INDEX_DREAMING_RUN_PATH, { aiIndexId }), {
    version: AI_INDEX_INTERNAL_API_VERSION,
  });

interface CreateAiIndexArgs {
  aiIndexId: string;
  properties: AiIndexProperties;
}

/**
 * Creates a new AI index. Fails with a 409 if the id already exists.
 */
export const createAiIndex = (
  http: HttpStart,
  { aiIndexId, properties }: CreateAiIndexArgs
): Promise<CreateAiIndexResponse> =>
  http.post<CreateAiIndexResponse>(AI_INDEX_PATH, {
    version: AI_INDEX_API_VERSION,
    body: JSON.stringify({ id: aiIndexId, ...properties }),
  });

interface PutAiIndexArgs {
  aiIndexId: string;
  properties: AiIndexProperties;
}

/**
 * Creates or fully replaces an AI index record.
 */
export const putAiIndex = (
  http: HttpStart,
  { aiIndexId, properties }: PutAiIndexArgs
): Promise<PutAiIndexResponse> =>
  http.put<PutAiIndexResponse>(buildPath(AI_INDEX_BY_ID_PATH, { aiIndexId }), {
    version: AI_INDEX_API_VERSION,
    body: JSON.stringify(properties),
  });

interface PutAiIndexFeedbackAnalysisArgs {
  aiIndexId: string;
  feedbackAnalysis: AiIndexFeedbackAnalysis;
}

/**
 * Replaces the feedback analysis configuration without touching the rest of the
 * AI index. Unlike {@link putAiIndex} this also works on managed AI indices.
 */
export const putAiIndexFeedbackAnalysis = (
  http: HttpStart,
  { aiIndexId, feedbackAnalysis }: PutAiIndexFeedbackAnalysisArgs
): Promise<PutAiIndexFeedbackAnalysisResponse> =>
  http.put<PutAiIndexFeedbackAnalysisResponse>(
    buildPath(AI_INDEX_FEEDBACK_ANALYSIS_PATH, { aiIndexId }),
    {
      version: AI_INDEX_INTERNAL_API_VERSION,
      body: JSON.stringify(feedbackAnalysis),
    }
  );

interface DeleteAiIndexArgs {
  aiIndexId: string;
  deleteKnowledgeIndicators?: boolean;
  deleteAutomations?: boolean;
}

export const deleteAiIndex = (
  http: HttpStart,
  { aiIndexId, deleteKnowledgeIndicators = false, deleteAutomations = false }: DeleteAiIndexArgs
): Promise<DeleteAiIndexResponse> =>
  http.delete<DeleteAiIndexResponse>(buildPath(AI_INDEX_BY_ID_PATH, { aiIndexId }), {
    version: AI_INDEX_API_VERSION,
    query: {
      delete_knowledge_indicators: deleteKnowledgeIndicators,
      delete_automations: deleteAutomations,
    },
  });
