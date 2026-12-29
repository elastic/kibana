/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, isoDateTime, lazySchema } from '@kbn/zod/v4';
import type { ProposalConfidence, ProposalImpact, ProposalStatus } from '@kbn/proposals-common';
import type { InvestigationEvidence } from '../evidence/evidence';
import type { Hypothesis } from '../hypotheses/hypotheses';
import { INVESTIGATION_SUBJECT_TYPES, MAX_SUBJECT_ID_LENGTH } from '../subjects/constants';
import type {
  AlertSubjectSnapshot,
  InvestigationSubjectTriggerType,
  InvestigationSubjectType,
  SlackThreadSubject,
  SubjectVia,
} from '../subjects/subject';
import {
  DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS,
  DEFAULT_INVESTIGATIONS_PAGE_SIZE,
  INVESTIGATION_ASSIGNEE_NONE,
  INVESTIGATION_METADATA_STATUSES,
  INVESTIGATION_SEVERITIES,
  INVESTIGATION_SEVERITY_NONE,
  INVESTIGATIONS_SORT_FIELDS,
  MAX_INVESTIGATION_CANDIDATES,
  MAX_INVESTIGATIONS_HISTOGRAM_BUCKETS,
  MAX_INVESTIGATION_FILTER_VALUES,
  MAX_INVESTIGATION_ID_FILTER_VALUES,
  MAX_INVESTIGATIONS_PAGE_SIZE,
} from './constants';
import type { INVESTIGATION_RUN_STATUSES } from './constants';

const MAX_ID_LENGTH = 256;
const MAX_FILTER_TEXT_LENGTH = 256;

export type InvestigationSeverity = (typeof INVESTIGATION_SEVERITIES)[number];
/** A severity filter value: a severity, or `none` for investigations without one. */
export type InvestigationSeverityFilterValue =
  | InvestigationSeverity
  | typeof INVESTIGATION_SEVERITY_NONE;
export type InvestigationRunStatus = (typeof INVESTIGATION_RUN_STATUSES)[number];
export type InvestigationMetadataStatus = (typeof INVESTIGATION_METADATA_STATUSES)[number];
export type InvestigationsSortField = (typeof INVESTIGATIONS_SORT_FIELDS)[number];

/**
 * A multi-valued filter. A query string sends one value as a string and several as repeated
 * keys, so both forms are accepted and normalized to an array.
 */
const multiValued = <TItem extends z.ZodType>(
  item: TItem,
  maxValues: number = MAX_INVESTIGATION_FILTER_VALUES
) =>
  z
    .union([item, z.array(item).min(1).max(maxValues)])
    .transform((value): Array<z.output<TItem>> => (Array.isArray(value) ? value : [value]))
    .optional();

export const investigationIdSchema = z.string().min(1).max(MAX_ID_LENGTH);

export const investigationIdParamsSchema = z.object({ id: investigationIdSchema });

/** Filters shared by the list and the severity counts. All of them are ANDed. */
export const investigationFiltersSchema = lazySchema(() =>
  z.object({
    /** Investigation (conversation) ids, for reading a known set such as the cards on screen. */
    id: multiValued(investigationIdSchema, MAX_INVESTIGATION_ID_FILTER_VALUES),
    status: multiValued(z.enum(INVESTIGATION_METADATA_STATUSES)),
    /** `none` matches investigations whose severity has not been set. */
    severity: multiValued(z.enum([...INVESTIGATION_SEVERITIES, INVESTIGATION_SEVERITY_NONE])),
    /**
     * True: only investigations a worker is running for now (see `in_progress`). False: the rest.
     * `true`/`false` from a query string, or a boolean from an in-process caller.
     */
    in_progress: z
      .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
      .optional(),
    /** User profile uids, or `none` for investigations nobody is assigned to. */
    assignee: multiValued(
      z.union([z.literal(INVESTIGATION_ASSIGNEE_NONE), z.string().min(1).max(MAX_ID_LENGTH)])
    ),
    /** True: only investigations with a proposed action awaiting a decision. False: the rest. */
    has_pending_proposal: z
      .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
      .optional(),
    /** Only investigations with a pending proposed action in one of these categories. */
    proposal_category: multiValued(z.string().min(1).max(MAX_FILTER_TEXT_LENGTH)),
    subject_type: multiValued(z.enum(INVESTIGATION_SUBJECT_TYPES)),
    subject_id: multiValued(z.string().min(1).max(MAX_SUBJECT_ID_LENGTH)),
    /** Impacted entity ids or names, matched exactly. An investigation about any of them matches. */
    entity: multiValued(z.string().min(1).max(MAX_FILTER_TEXT_LENGTH)),
    /** Case-insensitive text matched against the title, summary, and verdict. */
    query: z.string().trim().min(1).max(MAX_FILTER_TEXT_LENGTH).optional(),
    created_after: isoDateTime({ offset: true }).optional(),
    created_before: isoDateTime({ offset: true }).optional(),
    /** Last modified (`updated_at`) at or after this time. */
    updated_after: isoDateTime({ offset: true }).optional(),
    /** Last modified (`updated_at`) at or before this time. */
    updated_before: isoDateTime({ offset: true }).optional(),
  })
);
export type InvestigationFiltersInput = z.input<typeof investigationFiltersSchema>;
export type InvestigationFilters = z.output<typeof investigationFiltersSchema>;

export const listInvestigationsQuerySchema = investigationFiltersSchema
  .extend({
    sort_field: z.enum(INVESTIGATIONS_SORT_FIELDS).default('created_at'),
    sort_order: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().min(1).default(1),
    per_page: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_INVESTIGATIONS_PAGE_SIZE)
      .default(DEFAULT_INVESTIGATIONS_PAGE_SIZE),
  })
  .refine(({ page, per_page: perPage }) => page * perPage <= MAX_INVESTIGATION_CANDIDATES, {
    message: `page * per_page must not exceed ${MAX_INVESTIGATION_CANDIDATES}; investigations beyond that are not reachable through this API`,
  });
export type ListInvestigationsQueryInput = z.input<typeof listInvestigationsQuerySchema>;
export type ListInvestigationsQuery = z.output<typeof listInvestigationsQuerySchema>;

/** The investigation template fields this API reads. A missing status reads as open. */
export interface InvestigationMetadata {
  status: InvestigationMetadataStatus;
  severity?: InvestigationSeverity;
  /** What happened. */
  summary?: string;
  /** The conclusion. */
  verdict?: string;
  /** User profile uids of the assignees. Absent when nobody is assigned. */
  assignees?: string[];
}

/** What the investigation is about, one entry per subject. */
export interface InvestigationSubjectResponse {
  type: InvestigationSubjectType;
  id: string;
  summary?: string;
  trigger_type?: InvestigationSubjectTriggerType;
  /** What the subject triggered the investigation through (e.g. an automation); UI marks Trigger (automated). */
  via?: SubjectVia;
  snapshot?: AlertSubjectSnapshot;
  slack?: SlackThreadSubject;
  created_at: string;
  updated_at?: string;
}

export interface InvestigationImpactEntityResponse {
  id: string;
  name?: string;
  type?: string;
  feature_id?: string;
  stream_name?: string;
  evidence?: InvestigationEvidence;
}

export interface InvestigationImpactResponse {
  summary?: string;
  evidence?: InvestigationEvidence;
  entities: InvestigationImpactEntityResponse[];
  created_at: string;
  updated_at?: string;
}

export interface InvestigationHypothesesResponse {
  hypotheses: Hypothesis[];
  created_at: string;
  updated_at?: string;
}

/** A proposed action on the investigation, without its action input or decision details. */
export interface InvestigationProposalSummary {
  id: string;
  title: string;
  comment: string;
  status: ProposalStatus;
  impact: ProposalImpact;
  confidence: ProposalConfidence;
  category?: string;
  created_at: string;
  decided_at?: string;
}

/** An investigation in a list: the conversation, its metadata, subjects, and impact. */
export interface InvestigationSummary {
  /** The conversation id. */
  id: string;
  /** The conversation title, which Agent Builder generates from the investigation's first round. */
  title: string;
  /**
   * Agent Builder has not generated the title yet, so `title` is empty or its placeholder. UIs show
   * a fallback then, such as the first subject.
   */
  title_pending: boolean;
  created_at: string;
  updated_at: string;
  agent_id: string;
  metadata: InvestigationMetadata;
  /**
   * A worker is still running for it: it is open, and one of its `workflow_execution_ids` is not in
   * a terminal status, and neither it nor a run below it in its sub-workflow chain waits for input.
   */
  in_progress: boolean;
  /**
   * How the latest workflow run ended when it did not finish: `failed` with nothing to show for it,
   * `incomplete` with partial results. Absent otherwise, and for a closed investigation.
   */
  run_status?: InvestigationRunStatus;
  subjects: InvestigationSubjectResponse[];
  impact?: InvestigationImpactResponse;
  /**
   * Proposed actions waiting for a decision (pending and not past their deadline). Absent when the proposals plugin is unavailable or
   * the caller may not read proposals.
   */
  pending_proposal_count?: number;
  /** Pending proposed actions per category. Absent when `pending_proposal_count` is. */
  pending_proposals_by_category?: Record<string, number>;
}

/** One investigation, with hypotheses and proposed actions. */
export interface Investigation extends InvestigationSummary {
  hypotheses?: InvestigationHypothesesResponse;
  proposals: InvestigationProposalSummary[];
}

export interface ListInvestigationsResponse {
  results: InvestigationSummary[];
  /** `total` counts at most {@link MAX_INVESTIGATION_CANDIDATES} investigations. */
  pagination: { total: number; page: number; per_page: number };
}

/** Filtered investigations per severity. Investigations without a severity are not counted. */
export type InvestigationSeverityCounts = Record<InvestigationSeverity, number>;

/**
 * Counts of the filtered investigations per filter value. Each facet counts over the filters
 * other than its own, so a filter's options show what selecting them would return.
 */
export interface InvestigationFacets {
  total: number;
  status: { open: number; in_progress: number; closed: number };
  /** Investigations without a severity are counted under `none`. */
  severity: Record<InvestigationSeverity | typeof INVESTIGATION_SEVERITY_NONE, number>;
  /** By user profile uid. Investigations nobody is assigned to are counted under `none`. */
  assignee: Record<string, number>;
  /** Pending proposed actions' investigations, by category. */
  proposal_category: Record<string, number>;
  has_pending_proposal: { yes: number; no: number };
  /** By impacted entity name (or id when it has none). */
  entity: Record<string, number>;
}

export const investigationsHistogramQuerySchema = lazySchema(() =>
  investigationFiltersSchema.extend({
    /** Number of equal-width creation-time buckets between `created_after` and `created_before`. */
    buckets: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_INVESTIGATIONS_HISTOGRAM_BUCKETS)
      .default(DEFAULT_INVESTIGATIONS_HISTOGRAM_BUCKETS),
  })
);
export type InvestigationsHistogramQuery = z.output<typeof investigationsHistogramQuerySchema>;

/**
 * Filtered investigations per creation-time bucket and severity. The range is `created_after` to
 * `created_before` (default: the span of the matching investigations, ending now). Investigations
 * without a severity are not counted.
 */
export interface InvestigationsHistogram {
  /** ISO start of the first bucket and end of the last. */
  from: string;
  to: string;
  buckets: Array<{ from: string; to: string; counts: InvestigationSeverityCounts }>;
  /** Highest single count in any bucket and severity, so a chart can share one scale. */
  max: number;
}
