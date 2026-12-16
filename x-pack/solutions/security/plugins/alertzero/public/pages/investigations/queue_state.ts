/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import {
  INVESTIGATION_SEVERITIES,
  INVESTIGATION_SEVERITY_NONE,
  INVESTIGATIONS_SORT_FIELDS,
  MAX_INVESTIGATION_CANDIDATES,
  MAX_INVESTIGATION_FILTER_VALUES,
  MAX_INVESTIGATIONS_PAGE_SIZE,
} from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import type {
  InvestigationFiltersInput,
  InvestigationMetadataStatus,
  InvestigationSeverityFilterValue,
  InvestigationsSortField,
} from '@kbn/agentic-investigations-plugin/common';

/** The statuses the queue shows. `in_progress` is derived: an open investigation a worker is running. */
export const QUEUE_STATUSES = ['open', 'in_progress', 'closed'] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

/** `assignee` value that stands for the viewing user, so a link or view works for whoever opens it. */
export const ASSIGNEE_ME = 'me' as const;

export const SEVERITY_FILTER_VALUES: readonly InvestigationSeverityFilterValue[] = [
  ...INVESTIGATION_SEVERITIES,
  INVESTIGATION_SEVERITY_NONE,
];

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export type SortOrder = 'asc' | 'desc';

/** Search, filters, sort and paging of the investigations queue, as the URL carries them. */
export interface QueueState {
  query: string;
  status: QueueStatus[];
  severity: InvestigationSeverityFilterValue[];
  /** User profile uids, `none`, or `me`. */
  assignee: string[];
  hasPendingProposal?: boolean;
  proposalCategory: string[];
  /** Impacted entity names (or ids). An investigation about any of them matches. */
  entity: string[];
  /** Date math bounds on the creation time. */
  createdFrom: string;
  createdTo: string;
  sortField: InvestigationsSortField;
  sortOrder: SortOrder;
  page: number;
  perPage: number;
}

export type QueueFilters = Omit<QueueState, 'sortField' | 'sortOrder' | 'page' | 'perPage'>;

/**
 * The statuses the queue filters to by default: everything not closed. "In progress" is open work
 * too, so it is not hidden with the closed ones.
 */
export const DEFAULT_QUEUE_STATUSES: readonly QueueStatus[] = Object.freeze([
  'open',
  'in_progress',
] as const);

/**
 * `status` URL value for "no status filter". An absent `status` reads as the default filter, so
 * showing every status needs a value of its own.
 */
export const STATUS_ALL = 'all' as const;

export const DEFAULT_QUEUE_STATE: Readonly<QueueState> = Object.freeze({
  query: '',
  status: [...DEFAULT_QUEUE_STATUSES],
  severity: [],
  assignee: [],
  hasPendingProposal: undefined,
  proposalCategory: [],
  entity: [],
  createdFrom: 'now-7d',
  createdTo: 'now',
  // Most recently updated first.
  sortField: 'updated_at',
  sortOrder: 'desc',
  page: 1,
  perPage: 10,
});

export const QUEUE_URL_PARAMS = {
  query: 'query',
  status: 'status',
  severity: 'severity',
  assignee: 'assignee',
  hasPendingProposal: 'has_pending_proposal',
  proposalCategory: 'proposal_category',
  entity: 'entity',
  createdFrom: 'created_from',
  createdTo: 'created_to',
  sortField: 'sort_field',
  sortOrder: 'sort_order',
  page: 'page',
  perPage: 'per_page',
} as const;

const MAX_TEXT_LENGTH = 256;

const isOneOf =
  <T extends string>(values: readonly T[]) =>
  (value: string): value is T =>
    values.some((candidate) => candidate === value);

const isQueueStatus = isOneOf(QUEUE_STATUSES);
const isSeverityFilterValue = isOneOf(SEVERITY_FILTER_VALUES);
const isSortField = isOneOf(INVESTIGATIONS_SORT_FIELDS);

const unique = <T>(values: T[]): T[] => Array.from(new Set(values));

const readList = (params: URLSearchParams, key: string): string[] =>
  unique(
    params.getAll(key).filter((value) => value.length > 0 && value.length <= MAX_TEXT_LENGTH)
  ).slice(0, MAX_INVESTIGATION_FILTER_VALUES);

const readPositiveInt = (params: URLSearchParams, key: string): number | undefined => {
  const raw = params.get(key);
  if (raw === null || !/^\d+$/.test(raw)) {
    return undefined;
  }
  const value = Number(raw);
  return value >= 1 ? value : undefined;
};

/**
 * `now`-relative date math or an ISO date, which is what the date picker writes. Checked before
 * parsing, because the parser warns on anything else.
 */
const DATE_MATH_SHAPE = /^(now|\d{4}-\d{2}-\d{2})/;

const isDateMath = (value: string | null): value is string =>
  value !== null &&
  value.length <= MAX_TEXT_LENGTH &&
  DATE_MATH_SHAPE.test(value) &&
  dateMath.parse(value)?.isValid() === true;

const sameValues = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value) => right.includes(value));

/** True when `statuses` is the default status filter, in any order. */
export const isDefaultStatusFilter = (statuses: readonly QueueStatus[]): boolean =>
  sameValues(statuses, DEFAULT_QUEUE_STATUSES);

/**
 * No `status` reads as the default filter, `all` as no filter, and anything else as the statuses
 * it names. A parameter naming no known status reads as the default.
 */
const readStatuses = (params: URLSearchParams): QueueStatus[] => {
  const values = readList(params, QUEUE_URL_PARAMS.status);
  if (values.includes(STATUS_ALL)) {
    return [];
  }
  const statuses = values.filter(isQueueStatus);
  return statuses.length > 0 ? statuses : [...DEFAULT_QUEUE_STATUSES];
};

/** Reads the queue state from a URL search string. Anything missing or invalid reads as its default. */
export const parseQueueState = (search: string): QueueState => {
  const params = new URLSearchParams(search);
  const pendingParam = params.get(QUEUE_URL_PARAMS.hasPendingProposal);
  const sortField = params.get(QUEUE_URL_PARAMS.sortField);
  const sortOrder = params.get(QUEUE_URL_PARAMS.sortOrder);
  const createdFrom = params.get(QUEUE_URL_PARAMS.createdFrom);
  const createdTo = params.get(QUEUE_URL_PARAMS.createdTo);
  const perPageParam = readPositiveInt(params, QUEUE_URL_PARAMS.perPage);
  const perPage =
    perPageParam !== undefined && perPageParam <= MAX_INVESTIGATIONS_PAGE_SIZE
      ? perPageParam
      : DEFAULT_QUEUE_STATE.perPage;
  // The API cannot reach past its candidate ceiling, so a deeper page reads as the first.
  const pageParam = readPositiveInt(params, QUEUE_URL_PARAMS.page);
  const page =
    pageParam !== undefined && pageParam * perPage <= MAX_INVESTIGATION_CANDIDATES
      ? pageParam
      : DEFAULT_QUEUE_STATE.page;

  return {
    query: (params.get(QUEUE_URL_PARAMS.query) ?? '').slice(0, MAX_TEXT_LENGTH),
    status: readStatuses(params),
    severity: readList(params, QUEUE_URL_PARAMS.severity).filter(isSeverityFilterValue),
    assignee: readList(params, QUEUE_URL_PARAMS.assignee),
    hasPendingProposal:
      pendingParam === 'true' ? true : pendingParam === 'false' ? false : undefined,
    proposalCategory: readList(params, QUEUE_URL_PARAMS.proposalCategory),
    entity: readList(params, QUEUE_URL_PARAMS.entity),
    createdFrom: isDateMath(createdFrom) ? createdFrom : DEFAULT_QUEUE_STATE.createdFrom,
    createdTo: isDateMath(createdTo) ? createdTo : DEFAULT_QUEUE_STATE.createdTo,
    sortField:
      sortField !== null && isSortField(sortField) ? sortField : DEFAULT_QUEUE_STATE.sortField,
    sortOrder:
      sortOrder === 'asc' || sortOrder === 'desc' ? sortOrder : DEFAULT_QUEUE_STATE.sortOrder,
    page,
    perPage,
  };
};

/**
 * Writes the queue state over `current`, leaving parameters the queue does not own (such as the
 * open flyout) in place. Defaults are left out, so the default queue has a clean URL.
 */
export const serializeQueueState = (state: QueueState, current: string = ''): string => {
  const params = new URLSearchParams(current);
  Object.values(QUEUE_URL_PARAMS).forEach((key) => params.delete(key));

  const setList = (key: string, values: readonly string[]) =>
    values.forEach((value) => params.append(key, value));

  const query = state.query.trim();
  if (query) {
    params.set(QUEUE_URL_PARAMS.query, query);
  }
  if (state.status.length === 0) {
    params.set(QUEUE_URL_PARAMS.status, STATUS_ALL);
  } else if (!isDefaultStatusFilter(state.status)) {
    setList(QUEUE_URL_PARAMS.status, state.status);
  }
  setList(QUEUE_URL_PARAMS.severity, state.severity);
  setList(QUEUE_URL_PARAMS.assignee, state.assignee);
  if (state.hasPendingProposal !== undefined) {
    params.set(QUEUE_URL_PARAMS.hasPendingProposal, String(state.hasPendingProposal));
  }
  setList(QUEUE_URL_PARAMS.proposalCategory, state.proposalCategory);
  setList(QUEUE_URL_PARAMS.entity, state.entity);
  if (
    state.createdFrom !== DEFAULT_QUEUE_STATE.createdFrom ||
    state.createdTo !== DEFAULT_QUEUE_STATE.createdTo
  ) {
    params.set(QUEUE_URL_PARAMS.createdFrom, state.createdFrom);
    params.set(QUEUE_URL_PARAMS.createdTo, state.createdTo);
  }
  if (
    state.sortField !== DEFAULT_QUEUE_STATE.sortField ||
    state.sortOrder !== DEFAULT_QUEUE_STATE.sortOrder
  ) {
    params.set(QUEUE_URL_PARAMS.sortField, state.sortField);
    params.set(QUEUE_URL_PARAMS.sortOrder, state.sortOrder);
  }
  if (state.page !== DEFAULT_QUEUE_STATE.page) {
    params.set(QUEUE_URL_PARAMS.page, String(state.page));
  }
  if (state.perPage !== DEFAULT_QUEUE_STATE.perPage) {
    params.set(QUEUE_URL_PARAMS.perPage, String(state.perPage));
  }

  const next = params.toString();
  return next ? `?${next}` : '';
};

/**
 * The API's `status` and `in_progress` filters for the queue's three statuses. "In progress" is an
 * open investigation with `in_progress: true`, so "Open" alone excludes those.
 *
 * In progress together with Closed (and without Open) has no exact form in the API, which can only
 * apply `in_progress` to every status it returns. It is sent as open or closed, a superset.
 */
export const toStatusFilters = (
  statuses: readonly QueueStatus[]
): { status?: InvestigationMetadataStatus[]; in_progress?: boolean } => {
  const open = statuses.includes('open');
  const inProgress = statuses.includes('in_progress');
  const closed = statuses.includes('closed');

  if (statuses.length === 0 || (open && inProgress && closed)) {
    return {};
  }
  if (closed) {
    return open
      ? { status: ['open', 'closed'], in_progress: false }
      : inProgress
        ? { status: ['open', 'closed'] }
        : { status: ['closed'] };
  }
  if (open && inProgress) {
    return { status: ['open'] };
  }
  return { status: ['open'], in_progress: inProgress };
};

export interface QueueQueryContext {
  /** The viewing user's profile uid, which `me` resolves to. Absent when they have no profile. */
  currentUserUid?: string;
  /** The instant relative dates resolve against. Defaults to now. */
  now?: Date;
}

const resolveAssignees = (assignees: readonly string[], currentUserUid?: string): string[] =>
  unique(
    assignees.flatMap((assignee) => {
      if (assignee !== ASSIGNEE_ME) {
        return [assignee];
      }
      return currentUserUid ? [currentUserUid] : [];
    })
  );

const nonEmpty = <T>(values: T[]): T[] | undefined => (values.length > 0 ? values : undefined);

/** The filter query parameters shared by the list and the facets. */
export const toFiltersQuery = (
  filters: QueueFilters,
  { currentUserUid, now }: QueueQueryContext = {}
): InvestigationFiltersInput => {
  const createdAfter = dateMath.parse(filters.createdFrom, { forceNow: now });
  // An open-ended range has no upper bound, so investigations created after the read still match.
  const createdBefore =
    filters.createdTo === 'now'
      ? undefined
      : dateMath.parse(filters.createdTo, { forceNow: now, roundUp: true });
  const query = filters.query.trim();

  return {
    ...toStatusFilters(filters.status),
    severity: nonEmpty(filters.severity),
    assignee: nonEmpty(resolveAssignees(filters.assignee, currentUserUid)),
    has_pending_proposal: filters.hasPendingProposal,
    proposal_category: nonEmpty(filters.proposalCategory),
    entity: nonEmpty(filters.entity),
    query: query || undefined,
    created_after: createdAfter?.isValid() ? createdAfter.toISOString() : undefined,
    created_before: createdBefore?.isValid() ? createdBefore.toISOString() : undefined,
  };
};

/** The list request's query parameters, as `listInvestigationsQuerySchema` reads them. */
export type ListQuery = InvestigationFiltersInput & {
  sort_field: InvestigationsSortField;
  sort_order: SortOrder;
  page: number;
  per_page: number;
};

/** The list request's query parameters: the filters plus sort and paging. */
export const toListQuery = (state: QueueState, context: QueueQueryContext = {}): ListQuery => ({
  ...toFiltersQuery(state, context),
  sort_field: state.sortField,
  sort_order: state.sortOrder,
  page: state.page,
  per_page: state.perPage,
});

/** True when `assignee` names the viewing user but they have no profile to resolve it to. */
export const isAssigneeUnresolvable = (
  assignees: readonly string[],
  currentUserUid?: string
): boolean => assignees.includes(ASSIGNEE_ME) && !currentUserUid;

export const pickFilters = ({
  sortField,
  sortOrder,
  page,
  perPage,
  ...filters
}: QueueState): QueueFilters => filters;

/** `values` without `value` when it is there, and with it when it is not. */
export const toggleValue = <T>(values: readonly T[], value: T): T[] =>
  values.includes(value) ? values.filter((candidate) => candidate !== value) : [...values, value];
