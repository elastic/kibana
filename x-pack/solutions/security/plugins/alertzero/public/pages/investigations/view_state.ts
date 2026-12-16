/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  INVESTIGATION_ASSIGNEE_NONE,
  INVESTIGATIONS_SORT_FIELDS,
} from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import type { InvestigationViewState } from '@kbn/agentic-investigations-plugin/common/investigations/saved_view';
import {
  ASSIGNEE_ME,
  DEFAULT_QUEUE_STATE,
  DEFAULT_QUEUE_STATUSES,
  QUEUE_STATUSES,
  SEVERITY_FILTER_VALUES,
  type QueueState,
  type QueueStatus,
} from './queue_state';

/** Separates the bounds of a saved date range whose end is not `now`. */
const RANGE_SEPARATOR = '..';

/** A view in the Views list: a built-in preset, or one the user saved. */
export interface QueueView {
  id: string;
  name: string;
  state: InvestigationViewState;
  isBuiltIn: boolean;
}

/** The presets other than "Needs review" list work still to do, so they leave closed ones out. */
const ACTIVE_STATUSES: string[] = [...DEFAULT_QUEUE_STATUSES];

/**
 * Presets every user gets. They pin no date range, so applying one keeps the range in use.
 */
export const BUILT_IN_VIEWS: readonly QueueView[] = [
  {
    id: 'needs_review',
    name: i18n.translate('xpack.alertzero.investigations.views.needsReview', {
      defaultMessage: 'Needs review',
    }),
    state: { status: ['open'], has_pending_proposal: true },
    isBuiltIn: true,
  },
  {
    id: 'high_and_critical',
    name: i18n.translate('xpack.alertzero.investigations.views.highAndCritical', {
      defaultMessage: 'High and critical',
    }),
    state: { status: ACTIVE_STATUSES, severity: ['high', 'critical'] },
    isBuiltIn: true,
  },
  {
    id: 'assigned_to_me',
    name: i18n.translate('xpack.alertzero.investigations.views.assignedToMe', {
      defaultMessage: 'Assigned to me',
    }),
    state: { status: ACTIVE_STATUSES, assignee: [ASSIGNEE_ME] },
    isBuiltIn: true,
  },
  {
    id: 'unassigned',
    name: i18n.translate('xpack.alertzero.investigations.views.unassigned', {
      defaultMessage: 'Unassigned',
    }),
    state: { status: ACTIVE_STATUSES, assignee: [INVESTIGATION_ASSIGNEE_NONE] },
    isBuiltIn: true,
  },
];

const toCreatedRange = (from: string, to: string): string =>
  to === DEFAULT_QUEUE_STATE.createdTo ? from : `${from}${RANGE_SEPARATOR}${to}`;

const fromCreatedRange = (range: string): { createdFrom: string; createdTo: string } => {
  const [createdFrom, createdTo] = range.split(RANGE_SEPARATOR);
  return { createdFrom, createdTo: createdTo || DEFAULT_QUEUE_STATE.createdTo };
};

const nonEmpty = <T>(values: readonly T[]): T[] | undefined =>
  values.length > 0 ? [...values] : undefined;

/**
 * What saving the current queue as a view stores. Paging is not part of a view. A view without
 * `status` has no status filter, which is also what views saved before the queue defaulted to
 * open investigations meant.
 */
export const toViewState = (state: QueueState): InvestigationViewState => {
  const query = state.query.trim();
  return {
    query: query || undefined,
    status: nonEmpty(state.status),
    severity: nonEmpty(state.severity),
    assignee: nonEmpty(state.assignee),
    has_pending_proposal: state.hasPendingProposal,
    proposal_category: nonEmpty(state.proposalCategory),
    entity: nonEmpty(state.entity),
    created_range: toCreatedRange(state.createdFrom, state.createdTo),
    sort_field: state.sortField,
    sort_order: state.sortOrder,
  };
};

const isQueueStatus = (value: string): value is QueueStatus =>
  QUEUE_STATUSES.some((status) => status === value);

/**
 * The queue state a view opens: its filters and sort on the first page. A view without a date
 * range keeps `current`'s, and the page size is always the user's.
 */
export const applyViewState = (view: InvestigationViewState, current: QueueState): QueueState => {
  const range = view.created_range
    ? fromCreatedRange(view.created_range)
    : { createdFrom: current.createdFrom, createdTo: current.createdTo };
  const sortField = INVESTIGATIONS_SORT_FIELDS.find((field) => field === view.sort_field);

  return {
    query: view.query ?? '',
    status: (view.status ?? []).filter(isQueueStatus),
    severity: SEVERITY_FILTER_VALUES.filter((severity) => view.severity?.includes(severity)),
    assignee: view.assignee ?? [],
    hasPendingProposal: view.has_pending_proposal,
    proposalCategory: view.proposal_category ?? [],
    // Views saved before the Scope filter existed have no entities.
    entity: view.entity ?? [],
    ...range,
    sortField: sortField ?? DEFAULT_QUEUE_STATE.sortField,
    sortOrder: sortField && view.sort_order ? view.sort_order : DEFAULT_QUEUE_STATE.sortOrder,
    page: 1,
    perPage: current.perPage,
  };
};

const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value) => right.includes(value));

/** True when the queue shows exactly what the view would open, whatever the page. */
export const isViewActive = (view: InvestigationViewState, state: QueueState): boolean => {
  const applied = applyViewState(view, state);
  return (
    applied.query.trim() === state.query.trim() &&
    sameSet(applied.status, state.status) &&
    sameSet(applied.severity, state.severity) &&
    sameSet(applied.assignee, state.assignee) &&
    applied.hasPendingProposal === state.hasPendingProposal &&
    sameSet(applied.proposalCategory, state.proposalCategory) &&
    sameSet(applied.entity, state.entity) &&
    applied.createdFrom === state.createdFrom &&
    applied.createdTo === state.createdTo &&
    applied.sortField === state.sortField &&
    applied.sortOrder === state.sortOrder
  );
};

/** The first view the queue currently shows, built-in presets before saved ones. */
export const findActiveView = (
  views: readonly QueueView[],
  state: QueueState
): QueueView | undefined => views.find((view) => isViewActive(view.state, state));
