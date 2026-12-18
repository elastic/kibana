/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The review items one response lists; `total` counts the rest as well. */
export const MAX_LISTED_REVIEW_ITEMS = 50;

/** `resolving`: a person picked and the change is being applied. `outdated`: an item changed or is gone. */
export type ReviewItemStatus = 'pending' | 'resolving' | 'outdated';

/** One of the facts a review item is about, as it is stored now. */
export interface ReviewItemCandidate {
  id: string;
  title: string;
  content?: string;
  updated_at?: string;
}

/** Facts memory maintenance could not settle on its own. */
export interface ReviewItemHttp {
  id: string;
  kind: 'changed' | 'conflict';
  reason: string;
  status: ReviewItemStatus;
  /** The fact maintenance would keep. */
  suggested_id: string;
  /** What the suggested fact would say, when keeping it changes its content. */
  suggested_content?: string;
  /** The facts that still exist; fewer than two when the review item is outdated. */
  items: ReviewItemCandidate[];
}

export interface ListReviewItemsResponse {
  items: ReviewItemHttp[];
  total: number;
}

export interface ResolveReviewItemRequest {
  keep_id: string;
}

export interface ResolveReviewItemResponse {
  /** The review item that is being resolved; it differs from the requested one when the pick replaced it. */
  id: string;
}

/** `closed`: dismissed, or replaced by a newer review item. */
export type ReviewItemOutcome = 'pending' | 'resolving' | 'resolved' | 'failed' | 'closed';

export interface ReviewItemOutcomeResponse {
  outcome: ReviewItemOutcome;
  /** Why the change could not be applied. */
  error?: string;
}
