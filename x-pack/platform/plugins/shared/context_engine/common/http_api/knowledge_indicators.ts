/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiJsonValue } from '@kbn/context-engine-common';
import type { KiStatus } from '../ki_lifecycle_status';
import type { KiTypeCount } from './ai_indices';
import type { KiLifecycleStatus, KiReferenceRelation } from '../step_types/ki';

export interface KiListItem {
  id: string;
  index: string;
  type?: string;
  title?: string;
  updated_at?: string;
  expires_at?: string;
  /** Stored lifecycle status, or `expired` for active KIs past `expires_at`. */
  status: KiStatus;
}

/** Unfiltered store stats. */
export interface KiListSummary {
  total: number;
  counts_by_type: KiTypeCount[];
}

export interface ListKisResponse {
  kis: KiListItem[];
  total: number;
  summary: KiListSummary;
}

/** One KI type with its count and its first KIs in the requested sort. */
export interface KiGroup {
  type: string;
  count: number;
  kis: KiListItem[];
}

export interface ListKiGroupsResponse {
  /** KIs that match the filters. */
  total: number;
  /** KIs that match the filters but are in none of the returned groups. */
  total_other: number;
  /** The biggest types, `count` descending, then `type` ascending. */
  groups: KiGroup[];
}

export interface KiHistogramBucket {
  /** UTC day, `YYYY-MM-DD`. */
  date: string;
  count: number;
}

export interface KiHistogramResponse {
  /** One bucket per day, oldest first, days without KIs included. */
  buckets: KiHistogramBucket[];
}

export interface ListKiTypeCountsResponse {
  /** Matching types, `count` descending, then `type` ascending. */
  types: KiTypeCount[];
  /** More types exist than `MAX_KI_TYPE_COUNTS`. */
  truncated: boolean;
}

export interface KiDocumentProvenanceWriter {
  uri?: string;
  metadata?: Record<string, KiJsonValue>;
}

export interface KiDocumentGovernance {
  lifecycle?: {
    status?: string;
  };
  provenance?: {
    created_by?: KiJsonValue | KiDocumentProvenanceWriter;
    updated_by?: KiJsonValue | KiDocumentProvenanceWriter;
  };
}

export interface KiDocumentReference {
  uri?: string;
  relation?: KiReferenceRelation | string;
  description?: string;
}

export interface KiPrivilegeGroup {
  space: string;
  name?: string[];
  count?: number;
}

export interface KiDocumentPermissions {
  kibana?: {
    /** Elasticsearch returns a single object as stored when a document was indexed with one. */
    privileges?: KiPrivilegeGroup | KiPrivilegeGroup[];
  };
}

export interface KiDocument {
  id?: string;
  type?: string;
  title?: string;
  description?: string;
  content?: string;
  tags?: string[];
  '@timestamp'?: string;
  updated_at?: string;
  expires_at?: string;
  attributes?: Record<string, KiJsonValue>;
  references?: KiDocumentReference[];
  governance?: KiDocumentGovernance;
  permissions?: KiDocumentPermissions;
}

/** A KI a `ki://` reference points at, as it is now. */
export interface KiReferenceTarget {
  /** The backing index the KI is stored in. */
  index: string;
  title?: string;
  status?: KiLifecycleStatus;
}

export interface GetKiResponse {
  id: string;
  document: KiDocument;
  /**
   * The KIs the document's `ki://` references point at, by URI. A KI that is missing or not
   * visible in the current space is left out.
   */
  reference_targets?: Record<string, KiReferenceTarget>;
}

export interface UpdateKiBody {
  ki: {
    content: string;
  };
}

export interface UpdateKiResponse {
  id: string;
  status: 'updated' | 'noop';
}

export interface DeleteKiResponse {
  id: string;
}

export interface RestoreKiResponse {
  id: string;
}
