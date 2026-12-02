/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The `.kibana-` prefix is deliberate and permanent: `.kibana*` is already
 * granted to the `kibana_system` role, so this index needs no Elasticsearch-side
 * system index registration. `anonymization` ships
 * `.kibana-anonymization-profiles` on the same reasoning.
 */
export const PROPOSALS_INDEX_NAME = '.kibana-proposals' as const;

/** Shared by every route, so a caller versions the whole surface at once. */
export const PROPOSALS_API_VERSION = '1' as const;

/** Agent Builder tool that appends a revision to a proposal chain. */
export const PROPOSALS_REVISE_TOOL_ID = 'platform.proposals.revise' as const;

export const PROPOSALS_INTERNAL_URL = '/internal/proposals' as const;
export const PROPOSAL_BY_ID_URL = `${PROPOSALS_INTERNAL_URL}/{id}` as const;
export const PROPOSAL_APPROVE_URL = `${PROPOSALS_INTERNAL_URL}/{id}/approve` as const;
export const PROPOSAL_DISMISS_URL = `${PROPOSALS_INTERNAL_URL}/{id}/dismiss` as const;
/** Marks a to-do proposal that was marked as applied as not applied, re-offering it. */
export const PROPOSAL_REOPEN_URL = `${PROPOSALS_INTERNAL_URL}/{id}/reopen` as const;
export const PROPOSAL_REVISIONS_URL = `${PROPOSALS_INTERNAL_URL}/{proposalId}/revisions` as const;
export const PROPOSAL_CHARTS_SUMMARY_URL = `${PROPOSALS_INTERNAL_URL}/charts-summary` as const;

/** Agent Builder builtin tool through which an agent proposes an action in its conversation. */
export const PROPOSALS_CREATE_TOOL_ID = 'proposals.create' as const;

/**
 * Category of a proposal the analyst carries out themselves, and marks as applied once done. See
 * `isTodoProposal`. A producer sets it explicitly, since nothing about the proposal implies it.
 */
export const PROPOSAL_CATEGORY_TODO = 'todo' as const;

/**
 * Stand-in category for a proposal that carries no action and therefore has no
 * category of its own. Substituted on the read path rather than at write time:
 * the category vocabulary belongs to the solution that authored the action, so
 * the stored document keeps `category` absent. Without this, action-less
 * proposals fall out of every `BY category` aggregation and are invisible to
 * both the charts and the header count that reads from them.
 */
export const PROPOSAL_UNCATEGORIZED = 'uncategorized' as const;

/**
 * Ceiling on `windowHours * 60 / bucketMinutes`.
 *
 * Elasticsearch caps any ES|QL result set at `esql.query.result_truncation_max_size`
 * (10 000 by default) regardless of the LIMIT the query asks for — a user-supplied
 * limit is capped to the max rather than honoured. The per-bucket queries emit one
 * row per (bucket, category) and sort by bucket ascending, so a truncated result
 * loses the *most recent* buckets silently. Capping bucket count here keeps the
 * row count under that ceiling for any realistic number of categories.
 */
export const MAX_CHARTS_SUMMARY_BUCKETS = 1000;

/**
 * UI capabilities. Capabilities are namespaced by feature id rather than by
 * sub-feature, so each entity scopes its own names.
 */
export const PROPOSALS_UI_CAPABILITY_SHOW = 'showProposals' as const;
export const PROPOSALS_UI_CAPABILITY_DECIDE = 'decideProposals' as const;

/** Channel recorded on the workflow resume, for audit. */
export const PROPOSALS_RESUME_CHANNEL = 'proposals_api' as const;

/**
 * How aggressively a query should re-check a proposal `isProposalSettling` still reads true for
 * — an approved proposal whose action has not finished running yet. Shared so every list/detail
 * query settles on the same cadence, rather than each hook inventing its own.
 */
export const PROPOSAL_SETTLING_POLL_INTERVAL_MS = 3_000;

/**
 * The faster cadence for a settling proposal this browser tab approved, for
 * `PROPOSAL_FAST_SETTLING_WINDOW_MS` after the server accepts the approval. The analyst who
 * clicked is waiting on the result. Every other settling proposal keeps
 * `PROPOSAL_SETTLING_POLL_INTERVAL_MS`.
 */
export const PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS = 1_000;

/** How long after an approval in this tab its proposal keeps the faster cadence. */
export const PROPOSAL_FAST_SETTLING_WINDOW_MS = 60_000;
