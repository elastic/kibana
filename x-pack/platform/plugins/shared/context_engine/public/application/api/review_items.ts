/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPath } from '@kbn/core-http-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_REVIEW_ITEMS_PATH,
  AI_INDEX_REVIEW_ITEM_PATH,
  AI_INDEX_REVIEW_ITEM_RESOLVE_PATH,
} from '../../../common/constants';
import type {
  ListReviewItemsResponse,
  ResolveReviewItemRequest,
  ResolveReviewItemResponse,
  ReviewItemOutcomeResponse,
} from '../../../common/http_api/review_items';

/** Lists the changed values and conflicts of an AI index that wait for a person. */
export const listReviewItems = (
  http: HttpStart,
  { aiIndexId, signal }: { aiIndexId: string; signal?: AbortSignal }
): Promise<ListReviewItemsResponse> =>
  http.get<ListReviewItemsResponse>(buildPath(AI_INDEX_REVIEW_ITEMS_PATH, { aiIndexId }), {
    version: AI_INDEX_INTERNAL_API_VERSION,
    ...(signal ? { signal } : {}),
  });

/** Reads where a review item stands. */
export const getReviewItemOutcome = (
  http: HttpStart,
  {
    aiIndexId,
    reviewItemId,
    signal,
  }: { aiIndexId: string; reviewItemId: string; signal?: AbortSignal }
): Promise<ReviewItemOutcomeResponse> =>
  http.get<ReviewItemOutcomeResponse>(
    buildPath(AI_INDEX_REVIEW_ITEM_PATH, { aiIndexId, reviewItemId }),
    { version: AI_INDEX_INTERNAL_API_VERSION, ...(signal ? { signal } : {}) }
  );

/** Starts the change that keeps one fact of a review item and removes the others. */
export const resolveReviewItem = (
  http: HttpStart,
  { aiIndexId, reviewItemId, keepId }: { aiIndexId: string; reviewItemId: string; keepId: string }
): Promise<ResolveReviewItemResponse> => {
  const body: ResolveReviewItemRequest = { keep_id: keepId };
  return http.post<ResolveReviewItemResponse>(
    buildPath(AI_INDEX_REVIEW_ITEM_RESOLVE_PATH, { aiIndexId, reviewItemId }),
    { version: AI_INDEX_INTERNAL_API_VERSION, body: JSON.stringify(body) }
  );
};
