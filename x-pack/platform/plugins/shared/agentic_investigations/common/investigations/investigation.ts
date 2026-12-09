/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, isoDateTime, lazySchema } from '@kbn/zod/v4';
import { MAX_TAGS_PER_INVESTIGATION, tagInputSchema } from './tags';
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
  DEFAULT_INVESTIGATIONS_PAGE_SIZE,
  INVESTIGATION_METADATA_STATUSES,
  INVESTIGATION_SEVERITIES,
  INVESTIGATION_SEVERITY_NONE,
  INVESTIGATIONS_SORT_FIELDS,
  MAX_INVESTIGATION_CANDIDATES,
  MAX_INVESTIGATION_FILTER_VALUES,
  MAX_INVESTIGATION_ID_FILTER_VALUES,
  MAX_INVESTIGATIONS_PAGE_SIZE,
} from './constants';
import type { InvestigationRoutingState, InvestigationTeamRole } from './team_roles';

const MAX_ID_LENGTH = 256;
const MAX_FILTER_TEXT_LENGTH = 256;

export type InvestigationSeverity = (typeof INVESTIGATION_SEVERITIES)[number];
/** A severity filter value: a severity, or `none` for investigations without one. */
export type InvestigationSeverityFilterValue =
  | InvestigationSeverity
  | typeof INVESTIGATION_SEVERITY_NONE;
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
    /**
     * `key:value` tags. Values with the same key match any (OR); different keys must all match
     * (AND). So `tag=team:a&tag=team:b&tag=service:x` is (a OR b) AND x.
     */
    tag: multiValued(tagInputSchema, MAX_TAGS_PER_INVESTIGATION),
    /** Owning team slugs. `none` matches investigations with no team. */
    team: multiValued(z.string().min(1).max(MAX_FILTER_TEXT_LENGTH)),
    /** Services the investigation concerns (any of them), matched case-insensitively. */
    service: multiValued(z.string().min(1).max(MAX_FILTER_TEXT_LENGTH)),
    /** Only investigations with no tag for this key (for example `team`). */
    untagged_key: z.string().min(1).max(MAX_FILTER_TEXT_LENGTH).optional(),
    subject_type: multiValued(z.enum(INVESTIGATION_SUBJECT_TYPES)),
    subject_id: multiValued(z.string().min(1).max(MAX_SUBJECT_ID_LENGTH)),
    /** Impacted entity id or name, matched exactly. */
    entity: z.string().min(1).max(MAX_FILTER_TEXT_LENGTH).optional(),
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
  /** Effective tags people see and filter by (`key:value`). See `./tags`. */
  tags?: string[];
  /** Tags Nightshift inferred. */
  agent_tags?: string[];
  /** Tags a person added. */
  user_tags?: string[];
  /** Tags a person removed; the agent must not re-add them. */
  removed_tags?: string[];
  /** Tags Nightshift is not sure of. Shown for a person to confirm or dismiss; never filtered on. */
  suggested_tags?: string[];
  /** The owning team (a team slug). Absent when no team owns the investigation's services. */
  team?: string;
  /** `confirmed` once a person confirmed the ownership or chose the team; otherwise `suggested`. */
  team_status?: 'suggested' | 'confirmed';
  /** Where the team came from, in words, for a person to judge. */
  team_source?: string;
  /** A person chose the team, so automation leaves it alone. */
  team_set_by_person?: boolean;
  /** A team the investigation may belong to instead, for a person to accept. */
  handover_team?: string;
  /** Services the investigation concerns, the alerted one first, in lowercase. */
  services?: string[];
  /** Services causing the problem, which need the fix: found by the findings or chosen by a person. */
  causal_services?: string[];
  /** Services affected by the problem, once a person chose them. They never route. */
  impacted_services?: string[];
  /** A person chose the causal and impacted services: those two fields rule over `services`. */
  services_set_by_person?: boolean;
  /** Every team a person added the investigation to; `team` is the first of them. */
  teams?: string[];
  /** Teams owning the impacted services, suggested and not yet added. */
  team_suggestions?: string[];
  /** Suggested teams a person dismissed. */
  removed_teams?: string[];
  /** One line per tag, `"<tag> <- <source>"`, saying where Nightshift got it. */
  tag_evidence?: string[];
  /** Each team's part in the investigation: responsible (also `team` / `teams`) or affected. */
  team_roles?: InvestigationTeamRole[];
  /** The affected teams (slugs), for filtering; they never route the investigation. */
  affected_teams?: string[];
  /** How the investigation was routed, or why it was not. */
  routing?: InvestigationRoutingState;
  /** Teams suggested (not confirmed) as owner of the alerted-on service. They do not route. */
  suggested_owners?: string[];
  /** The service the findings place the cause in, when `handover_team` owns it. */
  handover_service?: string;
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
   * A worker is still running for it: it is open, no proposal awaits a decision, and one of its
   * `workflow_execution_ids` is not in a terminal status.
   */
  in_progress: boolean;
  subjects: InvestigationSubjectResponse[];
  impact?: InvestigationImpactResponse;
  /**
   * Proposed actions waiting for a decision (pending and not past their deadline). Absent when the proposals plugin is unavailable or
   * the caller may not read proposals.
   */
  pending_proposal_count?: number;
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

/** Owning teams of the filtered investigations, with counts. `none` have no team. */
export interface InvestigationTeamCounts {
  teams: Array<{ team: string; count: number }>;
  none: number;
}

/** Services of the filtered investigations, with counts. */
export interface InvestigationServiceCounts {
  services: Array<{ service: string; count: number }>;
}

/** Tags used by the filtered investigations. `truncated` when the candidate cap was reached. */
export interface InvestigationTagCounts {
  tags: Array<{ tag: string; count: number }>;
  truncated: boolean;
}
