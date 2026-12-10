/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationServiceRole } from '../../components/ui/investigation_services';
import type { InvestigationTeamRole } from '../../components/ui/investigation_teams';
import type { InvestigationSectionId } from './use_investigation_sections';

export type InvestigationsSeverityFilter = 'critical' | 'high' | 'medium' | 'low' | 'none';

/** List/filter states only — `in_progress` is a Home label, not a list state (it is Open). */
export type InvestigationsStateFilter = 'open' | 'closed';

export type InvestigationsGroupBy = 'severity' | 'service';

export interface InvestigationsUrlState {
  query: string;
  severity: InvestigationsSeverityFilter[];
  state: InvestigationsStateFilter[];
  /** Team slugs, responsible or affected; `none` is investigations with neither. */
  team?: string[];
  /** Which team column the picked teams are matched in; both when absent. */
  teamRole?: InvestigationTeamRole[];
  /** Services the investigation concerns. */
  service?: string[];
  /** Which service column the picked services are matched in; the whole list when absent. */
  serviceRole?: InvestigationServiceRole[];
  /** What the chart's rows are; severity when absent. */
  groupBy?: InvestigationsGroupBy;
  rangeFrom: string;
  rangeTo: string;
}

export const DEFAULT_INVESTIGATIONS_TIME_RANGE = {
  from: 'now-7d',
  to: 'now',
} as const;

/** Home time picker default — last 7 days. */
export const DEFAULT_HOMEPAGE_TIME_RANGE = {
  from: 'now-7d',
  to: 'now',
} as const;

export const INVESTIGATIONS_SEVERITY_OPTIONS: readonly InvestigationsSeverityFilter[] = [
  'critical',
  'high',
  'medium',
  'low',
  'none',
] as const;

export const INVESTIGATIONS_STATE_OPTIONS: readonly InvestigationsStateFilter[] = [
  'open',
  'closed',
] as const;

const SEVERITY_PARAMS = new Set<string>(INVESTIGATIONS_SEVERITY_OPTIONS);
const STATE_PARAMS = new Set<string>(INVESTIGATIONS_STATE_OPTIONS);

/** Home accordion → Investigations filters (severity and/or state). */
export const sectionIdToInvestigationsFilters = (
  id: InvestigationSectionId
): Pick<InvestigationsUrlState, 'severity' | 'state'> => {
  switch (id) {
    case 'in-progress':
      // In progress is a Home label; those investigations are Open on the list.
      return { severity: [], state: ['open'] };
    case 'closed':
      return { severity: [], state: ['closed'] };
    case 'not-rated':
      return { severity: ['none'], state: [] };
    case 'critical':
    case 'high':
    case 'medium':
    case 'low':
      return { severity: [id], state: [] };
    default: {
      const exhaustive: never = id;
      throw new Error(`Unhandled investigation section: ${exhaustive}`);
    }
  }
};

/** Maps a legacy `group=` deep link onto severity/state. */
const legacyGroupToFilters = (
  group: string
): Pick<InvestigationsUrlState, 'severity' | 'state'> => {
  switch (group) {
    case 'recent':
      return { severity: [], state: [] };
    case 'in-progress':
      return { severity: [], state: ['open'] };
    case 'closed':
      return { severity: [], state: ['closed'] };
    case 'not-rated':
      return { severity: ['none'], state: [] };
    case 'critical':
    case 'high':
    case 'medium':
    case 'low':
      return { severity: [group], state: [] };
    default:
      return { severity: [], state: [] };
  }
};

export const buildInvestigationsSearch = ({
  query,
  severity,
  state,
  team = [],
  service = [],
  teamRole = [],
  serviceRole = [],
  groupBy,
  rangeFrom,
  rangeTo,
}: InvestigationsUrlState): string => {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) {
    params.set('query', trimmed);
  }
  for (const value of severity) {
    params.append('severity', value);
  }
  for (const value of state) {
    params.append('state', value);
  }
  for (const value of team) {
    params.append('team', value);
  }
  for (const value of service) {
    params.append('service', value);
  }
  for (const value of teamRole) {
    params.append('teamRole', value);
  }
  for (const value of serviceRole) {
    params.append('serviceRole', value);
  }
  if (groupBy === 'service') {
    params.set('groupBy', groupBy);
  }
  if (rangeFrom !== DEFAULT_INVESTIGATIONS_TIME_RANGE.from) {
    params.set('rangeFrom', rangeFrom);
  }
  if (rangeTo !== DEFAULT_INVESTIGATIONS_TIME_RANGE.to) {
    params.set('rangeTo', rangeTo);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
};

export const buildInvestigationsPath = (state: InvestigationsUrlState): string =>
  `/investigations${buildInvestigationsSearch(state)}`;

export const parseInvestigationsSearch = (search: string): InvestigationsUrlState => {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const query = params.get('query') ?? '';

  let severity = params
    .getAll('severity')
    .filter((value): value is InvestigationsSeverityFilter => SEVERITY_PARAMS.has(value));
  let state = params.getAll('state').flatMap((value): InvestigationsStateFilter[] => {
    // Older links used state=in-progress; that label is Open on the list.
    if (value === 'in-progress') {
      return ['open'];
    }
    return STATE_PARAMS.has(value) ? [value as InvestigationsStateFilter] : [];
  });

  // Older Home “View all” links used `group=`; map once if the new params are absent.
  const groupRaw = params.get('group');
  if (groupRaw && severity.length === 0 && state.length === 0) {
    const mapped = legacyGroupToFilters(groupRaw);
    severity = mapped.severity;
    state = mapped.state;
  }

  const rangeFrom = params.get('rangeFrom') ?? DEFAULT_INVESTIGATIONS_TIME_RANGE.from;
  const rangeTo = params.get('rangeTo') ?? DEFAULT_INVESTIGATIONS_TIME_RANGE.to;

  // Older links had a separate `affected` filter; it is part of Team now.
  const team = [
    ...new Set([...params.getAll('team'), ...params.getAll('affected')].filter(Boolean)),
  ];
  const service = params.getAll('service').filter(Boolean);
  const teamRole = [...new Set(params.getAll('teamRole'))].filter(
    (value): value is InvestigationTeamRole => value === 'responsible' || value === 'impacted'
  );
  const serviceRole = [...new Set(params.getAll('serviceRole'))].filter(
    (value): value is InvestigationServiceRole => value === 'causal' || value === 'impacted'
  );

  return {
    query,
    severity,
    state,
    ...(team.length ? { team } : {}),
    ...(teamRole.length ? { teamRole } : {}),
    ...(service.length ? { service } : {}),
    ...(serviceRole.length ? { serviceRole } : {}),
    ...(params.get('groupBy') === 'service' ? { groupBy: 'service' as const } : {}),
    rangeFrom,
    rangeTo,
  };
};
