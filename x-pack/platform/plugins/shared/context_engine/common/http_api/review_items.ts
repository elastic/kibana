/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MaintenanceConfidence } from '../dreaming';
import type { MaintenanceItem, MaintenanceReviewTrigger } from '../step_types/gather_maintenance';

export const REVIEW_ITEM_KINDS = ['merge', 'changed', 'conflict'] as const;
export type ReviewItemKind = (typeof REVIEW_ITEM_KINDS)[number];

/** What maintenance would have done, had it not left the change for a person. */
export interface ReviewItemProposal {
  /** The fact or entity to keep. */
  winner_id: string;
  /** The facts or entities to tombstone. */
  loser_ids: string[];
  /** The text the kept one would get. Without any, it is kept as written. */
  title?: string;
  description?: string;
  content?: string;
}

/** A change memory maintenance left for a person to decide. */
export interface ReviewItem {
  id: string;
  kind: ReviewItemKind;
  trigger: MaintenanceReviewTrigger;
  confidence?: MaintenanceConfidence;
  reason: string;
  proposed: ReviewItemProposal;
  /** The facts or entities as they are now. One that was deleted is left out. */
  items: MaintenanceItem[];
  /** One of the items changed or was deleted since the review, so the proposal no longer fits. */
  stale: boolean;
  updated_at?: string;
}

export interface ListReviewItemsResponse {
  items: ReviewItem[];
  /** Pass as `after` to read the next page. Absent on the last page. */
  next_after?: string;
}

/**
 * `accept` applies the proposal. `keep` keeps `keep_id` as written and tombstones the others.
 * `dismiss` changes nothing.
 */
export const REVIEW_ITEM_DECISIONS = ['accept', 'keep', 'dismiss'] as const;
export type ReviewItemDecision = (typeof REVIEW_ITEM_DECISIONS)[number];

export interface ReviewItemResolution {
  id: string;
  decision: ReviewItemDecision;
  /** With `keep`: the fact or entity to keep. */
  keep_id?: string;
}

export interface ResolveReviewItemsBody {
  items: ReviewItemResolution[];
}

export type ReviewItemResolutionStatus =
  | 'resolved'
  | 'dismissed'
  | 'stale'
  | 'invalid'
  | 'not_found'
  | 'failed';

export interface ReviewItemResolutionResult {
  id: string;
  status: ReviewItemResolutionStatus;
  /** Why the review item was not resolved. */
  reason?: string;
  /** The fact or entity that was kept. */
  kept_id?: string;
  /** The facts or entities that were tombstoned. */
  tombstoned_ids?: string[];
}

export interface ResolveReviewItemsResponse {
  results: ReviewItemResolutionResult[];
}
