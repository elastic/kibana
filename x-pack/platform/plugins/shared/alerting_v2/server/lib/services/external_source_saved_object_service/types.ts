/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import type { ExternalSourceSavedObjectAttributes } from '../../../saved_objects';

export interface ExternalSourceSavedObjectDoc {
  id: string;
  attributes: ExternalSourceSavedObjectAttributes;
  version?: string;
  references: SavedObjectReference[];
}

export interface ExternalSourceSavedObjectWriteResult {
  id: string;
  version?: string;
}

/** Mapped fields external sources can be sorted by. `created_at` is the saved object's root field. */
export type ExternalSourceSavedObjectSortField =
  | 'metadata.name.keyword'
  | 'kind'
  | 'type'
  | 'created_at';

export interface FindExternalSourceSavedObjectsParams {
  page: number;
  perPage: number;
  search?: string;
  sortField?: ExternalSourceSavedObjectSortField;
  sortOrder?: 'asc' | 'desc';
  /** Only returns external sources whose saved object references this connector. */
  connectorId?: string;
  /** Only returns external sources whose `type` attribute is one of these. */
  types?: readonly string[];
}

export interface FindExternalSourceSavedObjectsResult {
  saved_objects: ExternalSourceSavedObjectDoc[];
  total: number;
}

export interface ExternalSourceSavedObjectServiceContract {
  create(params: {
    attrs: ExternalSourceSavedObjectAttributes;
    references: SavedObjectReference[];
    id?: string;
  }): Promise<ExternalSourceSavedObjectWriteResult>;
  get(id: string): Promise<ExternalSourceSavedObjectDoc>;
  update(params: {
    id: string;
    attrs: ExternalSourceSavedObjectAttributes;
    references: SavedObjectReference[];
    version: string;
  }): Promise<ExternalSourceSavedObjectWriteResult>;
  delete(params: { id: string }): Promise<void>;
  find(params: FindExternalSourceSavedObjectsParams): Promise<FindExternalSourceSavedObjectsResult>;
}
