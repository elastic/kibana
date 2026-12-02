/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ISavedObjectsSerializer, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { ObservableSortField } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';

export type { ObservableSortField };

export interface ObservableServiceContext {
  log: Logger;
  unsecuredSavedObjectsClient: SavedObjectsClientContract;
  savedObjectsSerializer: ISavedObjectsSerializer;
  /** The namespace of the request's space; every search runs in it. */
  namespace: string;
}

/**
 * The values an observable sorts by, as `getSortFields` lists the fields. `null` is a keyword the
 * index could not sort on because it is longer than the mapping's `ignore_above`.
 */
export type ObservableSortValues = Array<string | number | null>;

export interface ObservableKey {
  typeKey: string;
  value: string;
}

export interface ObservableToCreate extends ObservableKey {
  id: string;
  description: string | null;
  /**
   * Stamp the observables of one request one millisecond apart, in request order: previews and
   * pages sort oldest first and break ties by type key and value, not by request order.
   */
  createdAt: string;
}

export interface CaseWithFieldObservables {
  id: string;
  /** The observables stored in the case's `observables` field. */
  observables: Observable[];
}

export interface GetObservablesPreviewsOptions {
  /**
   * Log a failed search and return no previews instead of rejecting, for the response of a write
   * that is already saved: failing it would report the write as failed and skip what runs after.
   */
  ignoreErrors?: boolean;
}

export interface ObservablesPreview {
  /** How many `cases-observables` objects the case holds. */
  count: number;
  /** The case's oldest objects, oldest first. */
  oldest: Observable[];
}

export interface ObservablesPageItem {
  observable: Observable;
  /** The indexed sort values; items with identical values are ordered by observable ID. */
  sort: ObservableSortValues;
}

export interface FindObservablesPageArgs {
  caseId: string;
  perPage: number;
  searchAfter?: ObservableSortValues;
  /** Resume within a split group of equal sort values, after this saved-object ID. */
  afterTieId?: string;
  sortField: ObservableSortField;
  sortOrder: estypes.SortOrder;
  typeKeys?: string[];
  /** Matches values that start with it, ignoring case. */
  search?: string;
}

export interface CountCasesByKeysArgs {
  keys: ObservableKey[];
  /** Only objects of these owners count, so none do when it is empty. Every owner when not given. */
  owners?: string[];
  /** A case whose objects do not count, such as the case a search starts from. */
  excludeCaseId?: string;
}

export interface FindCasesByKeysArgs extends CountCasesByKeysArgs {
  /** Most cases kept. */
  size: number;
}

export interface CaseHoldingKeys {
  caseId: string;
  /** How many objects of the case hold any of the keys. */
  sharedCount: number;
}

export interface CasesHoldingKeys {
  cases: CaseHoldingKeys[];
  /** More cases hold the keys than were kept. */
  capped: boolean;
}

export interface ObservableMatches {
  /** How many objects of the case hold any of the keys. */
  total: number;
  /** The oldest of them, oldest first. */
  observables: Observable[];
}
