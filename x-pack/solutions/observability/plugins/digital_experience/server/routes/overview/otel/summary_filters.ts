/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import {
  PAGE_FILTER_NAMES,
  type OverviewFilterName,
  type OverviewFilters,
} from '../../../../common/overview_filters';
import { environmentFilter } from '../../../lib/helpers/environment';
import { termsFilterClauses } from '../../../lib/helpers/filter_clauses';
import { sessionOverlapFilters } from '../../../lib/helpers/session_overlap';
import { SESSION_FACET_FIELDS } from '../../sessions/list_sessions';

/**
 * The summary field of each Overview filter the session summaries have too, which they fill from
 * the same event attributes as the filter (`SESSION_ATTRIBUTE_FIELDS`). The page filters and the
 * KQL query read single events, which a summary doesn't keep.
 */
export const SUMMARY_FILTER_FIELDS = [
  ['browser', SESSION_FACET_FIELDS.browsers],
  ['os', SESSION_FACET_FIELDS.os],
  ['device', SESSION_FACET_FIELDS.devices],
  ['country', SESSION_FACET_FIELDS.countries],
  ['appVersion', 'service.version'],
] as const satisfies ReadonlyArray<readonly [OverviewFilterName, string]>;

/** Sessions with any included value of each filter and none of the excluded ones. */
export const summaryFilterClauses = (filters: OverviewFilters): QueryDslQueryContainer[] =>
  SUMMARY_FILTER_FIELDS.flatMap(([name, field]) => termsFilterClauses(field, filters[name] ?? []));

/**
 * Whether the session summaries can answer a request: the page filters and the KQL query read
 * single events, which a summary doesn't keep, so a request with either reads the events.
 */
export const canReadSummaries = (filters: OverviewFilters, kuery: unknown): boolean =>
  !kuery && PAGE_FILTER_NAMES.every((name) => (filters[name] ?? []).length === 0);

/** The summaries of an application's sessions that a summaries query reads. */
export interface SummariesScope {
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
  /** Only the filters the summaries have too (`canReadSummaries`) narrow the sessions. */
  filters?: OverviewFilters;
}

/** The summaries' environment field, as the Sessions list reads it. */
export const ENVIRONMENT_FIELD = 'environment';

/** Only sessions crossing an edge can contribute samples from outside the range. */
export const crossingSessionsFilter = (start: number, end: number): QueryDslQueryContainer => ({
  bool: {
    should: [{ range: { start_time: { lt: start } } }, { range: { end_time: { gt: end } } }],
    minimum_should_match: 1,
  },
});

const applicationClauses = ({
  serviceName,
  environment,
  filters = {},
}: Omit<SummariesScope, 'start' | 'end'>): QueryDslQueryContainer[] => [
  { term: { 'service.name': serviceName } },
  environmentFilter([ENVIRONMENT_FIELD], environment),
  ...summaryFilterClauses(filters),
];

/**
 * The sessions of the application in the environment, narrowed by the filters the summaries have,
 * whatever their time: the country map's query takes the range from Lens's time range, so that a
 * map opened elsewhere follows its time picker.
 */
export const summariesFiltersQuery = (
  scope: Omit<SummariesScope, 'start' | 'end'>
): QueryDslQueryContainer => ({ bool: { filter: applicationClauses(scope) } });

/**
 * The sessions of the application that overlap the period, in the environment and narrowed by the
 * filters the summaries have, as the `filter` of a summaries query.
 */
export const summariesScopeQuery = ({
  start,
  end,
  ...scope
}: SummariesScope): QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...applicationClauses(scope),
      ...sessionOverlapFilters({
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
      }),
    ],
  },
});
