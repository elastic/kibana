/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiJsonValue } from '@kbn/context-engine-common';
import type { KiStatus } from '../ki_lifecycle_status';
import type { KiTypeCount } from './ai_indices';
import type { KiReferenceRelation } from '../step_types/ki';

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
  /** Every matching KI, typed or not, past the type limit too. */
  total: number;
  /** Matching KIs without a type a client can filter by (none, or one longer than the limit). */
  untyped: number;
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

/** The KI a `ki://` reference points at, as it is now. */
export interface KiReferenceTarget {
  /** The backing index the KI is stored in. */
  index: string;
  status: KiStatus;
}

/** The stored relation, or `other` when it is missing or unknown. */
export type KiReferenceViewRelation = KiReferenceRelation | 'other';

interface KiReferenceViewBase {
  uri: string;
  relation: KiReferenceViewRelation;
}

/** A reference of a KI, ready to show. */
export type KiReferenceView =
  | (KiReferenceViewBase & {
      kind: 'ki';
      id: string;
      label?: string;
      /** Left out when the KI is missing or not visible in the current space. */
      target?: KiReferenceTarget;
    })
  | (KiReferenceViewBase & { kind: 'conversation'; id: string; label?: string })
  | (KiReferenceViewBase & { kind: 'session_turn'; date: string })
  | (KiReferenceViewBase & { kind: 'other'; label?: string });

export interface GetKiResponse {
  id: string;
  /** The KI as stored. */
  document: KiDocument;
  /** The document's references, in stored order, ready to show. */
  resolved_references: KiReferenceView[];
}

/** The fact or entity at the other end of a relationship, as it is now. */
export interface KiConnectionEnd {
  id: string;
  /** Left out, with `status`, when the KI is missing or not visible in the current space. */
  index?: string;
  status?: KiStatus;
  title?: string;
  type?: string;
}

/** `outgoing` when the relationship goes from the KI to `ki`, `incoming` when it goes from `ki` to the KI. */
export type KiConnectionDirection = 'outgoing' | 'incoming';

/** A relationship that links a KI, with the KI at its other end. */
export interface KiConnection {
  /** The relationship KI. */
  relationship: { id: string; title?: string };
  /** The relationship type, such as `hosts`, or `about` between a fact and the entity it is about. */
  relation: string;
  direction: KiConnectionDirection;
  ki: KiConnectionEnd;
}

export interface ListKiConnectionsResponse {
  /** Up to `MAX_KI_CONNECTIONS`, most recently updated relationship first. */
  connections: KiConnection[];
  /** More relationships link the KI than `connections` holds. */
  truncated: boolean;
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
