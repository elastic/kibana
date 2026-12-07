/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionListRow } from '../sessions/build_session_list';
import { severityRank } from '../sessions/build_session_list';
import { getSessionGroup } from '../sessions/agent_groups';
import type { FindingSummary } from '../sessions/policy_finding_counts';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';

export type PageTab = 'sessions' | 'agents' | 'policies' | 'sources';

/** What narrows the Activity list. It is the page's URL, so Back restores it and another page can link to it. */
export interface ActivityScope {
  /** The sessions on one asset, by the inventory row's key. */
  readonly assetKey?: string;
  /** The sessions that ran on one machine. */
  readonly hostId?: string;
  readonly hostName?: string;
  /** Only the sessions with an alert or a policy finding. */
  readonly withEvidence?: boolean;
  /** Only these sessions: those behind the leads. */
  readonly sessionIds?: readonly string[];
}

export type ActivitySortField = 'severity' | 'started';
export interface ActivitySort {
  readonly field: ActivitySortField;
  readonly direction: 'asc' | 'desc';
}
/** The highest severity first, and the newest first within a severity. */
export const DEFAULT_ACTIVITY_SORT: ActivitySort = { field: 'severity', direction: 'desc' };

export interface PageUrlState {
  readonly tab: PageTab;
  readonly scope: ActivityScope;
  readonly sort: ActivitySort;
}

const TAB_NAMES: Readonly<Record<PageTab, string>> = {
  agents: 'inventory',
  sessions: 'activity',
  policies: 'policies',
  sources: 'sources',
};
const TABS = Object.fromEntries(
  Object.entries(TAB_NAMES).map(([tab, name]) => [name, tab as PageTab])
);

/** The query parameters this page owns. Any other parameter in the URL is left as it was. */
const PARAMS = ['tab', 'asset', 'host', 'hostName', 'evidence', 'sessions', 'sort', 'dir'] as const;
const MAX_SESSION_IDS = 20;

export const parsePageUrl = (search: string): PageUrlState => {
  const params = new URLSearchParams(search);
  const sessionIds = (params.get('sessions') ?? '')
    .split(',')
    .filter(Boolean)
    .slice(0, MAX_SESSION_IDS);
  return {
    tab: TABS[params.get('tab') ?? ''] ?? 'agents',
    scope: {
      ...(params.get('asset') && { assetKey: params.get('asset') ?? undefined }),
      ...(params.get('host') && { hostId: params.get('host') ?? undefined }),
      ...(params.get('hostName') && { hostName: params.get('hostName') ?? undefined }),
      ...(params.get('evidence') === '1' && { withEvidence: true }),
      ...(sessionIds.length > 0 && { sessionIds }),
    },
    sort: {
      field: params.get('sort') === 'started' ? 'started' : 'severity',
      direction: params.get('dir') === 'asc' ? 'asc' : 'desc',
    },
  };
};

/** The query string for a state, with every parameter the page doesn't own kept from `search`. */
export const buildPageUrl = (search: string, { tab, scope, sort }: PageUrlState): string => {
  const params = new URLSearchParams(search);
  PARAMS.forEach((name) => params.delete(name));
  if (tab !== 'agents') params.set('tab', TAB_NAMES[tab]);
  // The scope belongs to Activity, so it is only in the URL there.
  if (tab === 'sessions') {
    if (scope.assetKey) params.set('asset', scope.assetKey);
    if (scope.hostId) params.set('host', scope.hostId);
    if (scope.hostName) params.set('hostName', scope.hostName);
    if (scope.withEvidence) params.set('evidence', '1');
    if (scope.sessionIds?.length) {
      params.set('sessions', scope.sessionIds.slice(0, MAX_SESSION_IDS).join(','));
    }
    if (sort.field !== DEFAULT_ACTIVITY_SORT.field) params.set('sort', sort.field);
    if (sort.direction !== DEFAULT_ACTIVITY_SORT.direction) params.set('dir', sort.direction);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
};

/** The link to the Activity list scoped to one machine, for another page to point at. */
export const getMachineActivityPath = (host: { hostId?: string; hostName?: string }): string =>
  buildPageUrl('', {
    tab: 'sessions',
    // A flyout opened by a machine's ID may only know the ID as its name, which says nothing more.
    scope: {
      hostId: host.hostId,
      hostName: host.hostName !== host.hostId ? host.hostName : undefined,
    },
    sort: DEFAULT_ACTIVITY_SORT,
  });

export const hasScope = (scope: ActivityScope): boolean =>
  !!(
    scope.assetKey ||
    scope.hostId ||
    scope.hostName ||
    scope.withEvidence ||
    scope.sessionIds?.length
  );

/**
 * The highest severity on a session, among its open alerts and the policy findings that still match. A session with
 * neither has none.
 */
export const getRowSeverity = (
  { session, detection }: SessionListRow,
  findings?: ReadonlyMap<string, FindingSummary>
): string | undefined => {
  const candidates = [
    detection?.openSeverity,
    ...[...(findings?.get(session.id)?.policies ?? [])].map(
      (policyId) => getPolicy(policyId)?.severity
    ),
  ].filter((severity): severity is string => !!severity);
  return candidates.sort((a, b) => severityRank(b) - severityRank(a))[0];
};

/** What a column sorts by. Severity sorts by its rank, then the start, so within a severity the newest is first. */
export const getSortValue = (
  row: SessionListRow,
  sort: ActivitySortField,
  findings?: ReadonlyMap<string, FindingSummary>
): number => {
  const started = Date.parse(row.session.start) || 0;
  return sort === 'started'
    ? started
    : severityRank(getRowSeverity(row, findings)) * 1e14 + started;
};

/** The rows a scope leaves in. */
export const scopeSessionRows = (
  rows: readonly SessionListRow[],
  scope: ActivityScope,
  findings?: ReadonlyMap<string, FindingSummary>
): SessionListRow[] => {
  const ids = scope.sessionIds ? new Set(scope.sessionIds) : undefined;
  return rows.filter(({ session, detection }) => {
    if (ids && !ids.has(session.id)) return false;
    if (scope.assetKey && getSessionGroup(session)?.key !== scope.assetKey) return false;
    if (
      (scope.hostId || scope.hostName) &&
      !(
        (scope.hostId && session.hostId === scope.hostId) ||
        (scope.hostName && session.hostName === scope.hostName)
      )
    ) {
      return false;
    }
    return !scope.withEvidence || !!detection || !!findings?.has(session.id);
  });
};
