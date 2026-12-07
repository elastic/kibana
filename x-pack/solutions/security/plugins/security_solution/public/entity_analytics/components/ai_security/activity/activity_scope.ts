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

export type ActivitySort = 'severity' | 'started';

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
const PARAMS = ['tab', 'asset', 'host', 'hostName', 'evidence', 'sessions', 'sort'] as const;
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
    sort: params.get('sort') === 'started' ? 'started' : 'severity',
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
    if (sort === 'started') params.set('sort', 'started');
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
    sort: 'severity',
  });

export const hasScope = (scope: ActivityScope): boolean =>
  !!(
    scope.assetKey ||
    scope.hostId ||
    scope.hostName ||
    scope.withEvidence ||
    scope.sessionIds?.length
  );

/** The highest severity on a session: its alert's or its policy findings'. */
export const getRowSeverityRank = (
  { session, detection }: SessionListRow,
  findings?: ReadonlyMap<string, FindingSummary>
): number => {
  const policy = findings?.get(session.id)?.newest;
  return Math.max(
    severityRank(detection?.severity),
    policy ? severityRank(getPolicy(policy.policyId)?.severity) : 0
  );
};

/** The rows a scope leaves in, in the order the sort gives. Rows with nothing in common with the scope are dropped. */
export const scopeSessionRows = (
  rows: readonly SessionListRow[],
  scope: ActivityScope,
  sort: ActivitySort,
  findings?: ReadonlyMap<string, FindingSummary>
): SessionListRow[] => {
  const ids = scope.sessionIds ? new Set(scope.sessionIds) : undefined;
  const kept = rows.filter(({ session, detection }) => {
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
  const byStart = (a: SessionListRow, b: SessionListRow) =>
    b.session.start.localeCompare(a.session.start);
  return [...kept].sort(
    sort === 'started'
      ? byStart
      : (a, b) => getRowSeverityRank(b, findings) - getRowSeverityRank(a, findings) || byStart(a, b)
  );
};
