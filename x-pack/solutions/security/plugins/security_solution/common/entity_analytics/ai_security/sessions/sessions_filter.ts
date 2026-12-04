/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAgentGroup, type AgentGroup } from '../groups/agent_group';
import { getSessionId, type AiAgentSessionSummary } from './session_summary';

/** One asset the list can be narrowed to. Every field given has to match. */
export interface SessionsAssetFilter {
  readonly agentName: string;
  /** Match the exact inventory group, including missing user or machine on an install. */
  readonly groupKey?: string;
  readonly agentId?: string;
  /** The account email as a source reported it, compared without case. */
  readonly requesterEmail?: string;
  readonly hostId?: string;
  readonly userName?: string;
}

/**
 * What of the sessions a caller asks for. The user, host and account parts are alternatives: a
 * session that matches any of them is returned. `asset` narrows what they return.
 */
export interface SessionsFilter {
  /** A tool and the account email the vendor reported. */
  readonly accounts?: ReadonlyArray<{ readonly tool: string; readonly email: string }>;
  /** Emails of any tool, for an account the store has no vendor row for. */
  readonly emails?: readonly string[];
  readonly hostId?: string;
  readonly hostName?: string;
  /** The OS user a tool ran as, where there is no account. */
  readonly userName?: string;
  readonly asset?: SessionsAssetFilter;
}

export const assetFilterForRow = (
  row: AgentGroup & {
    toolName: string;
    agentId?: string;
    accountEmail?: string;
    hostId?: string;
    userName?: string;
  }
): SessionsFilter => ({
  asset: {
    groupKey: row.key,
    agentName: row.toolName,
    ...(row.kind === 'hosted' && { agentId: row.agentId }),
    ...(row.kind === 'account' && { requesterEmail: row.accountEmail }),
    ...(row.kind === 'install' && { hostId: row.hostId, userName: row.userName }),
  },
});

const lower = (value: string | undefined): string | undefined => value?.toLowerCase();

const hasAnyPart = ({ accounts, emails, hostId, hostName, userName }: SessionsFilter): boolean =>
  !!accounts?.length || !!emails?.length || !!hostId || !!hostName || !!userName;

/** Whether one summary is in what the filter asks for. A filter with no part returns everything. */
export const matchesSessionsFilter = (
  summary: AiAgentSessionSummary,
  filter: SessionsFilter | undefined
): boolean => {
  if (!filter) return true;
  const requester = lower(summary.ai_agent_session.requester_email);
  const agentName = summary.gen_ai.agent.name;
  if (hasAnyPart(filter)) {
    const byAccount = (filter.accounts ?? []).some(
      ({ tool, email }) => agentName === tool && requester === lower(email)
    );
    const byEmail = (filter.emails ?? []).some((email) => requester === lower(email));
    const byHost = filter.hostId
      ? summary.host?.id === filter.hostId
      : !!filter.hostName && summary.host?.name === filter.hostName;
    const byUser = !!filter.userName && summary.user?.name === filter.userName;
    if (!byAccount && !byEmail && !byHost && !byUser) return false;
  }
  const { asset } = filter;
  if (!asset) return true;
  if (asset.groupKey !== undefined) {
    return (
      getAgentGroup({
        toolName: agentName,
        agentId: summary.gen_ai.agent.id,
        requesterEmail: summary.ai_agent_session.requester_email,
        hostId: summary.host?.id,
        userName: summary.user?.name,
      })?.key === asset.groupKey && agentName === asset.agentName
    );
  }
  return (
    agentName === asset.agentName &&
    (asset.agentId === undefined || summary.gen_ai.agent.id === asset.agentId) &&
    (asset.requesterEmail === undefined || requester === lower(asset.requesterEmail)) &&
    (asset.hostId === undefined || summary.host?.id === asset.hostId) &&
    (asset.userName === undefined || summary.user?.name === asset.userName)
  );
};

/** The summaries that start in the window and match the filter, newest first. */
export const selectSessions = (
  summaries: readonly AiAgentSessionSummary[],
  { from, to, filter }: { from?: string; to?: string; filter?: SessionsFilter }
): AiAgentSessionSummary[] =>
  summaries
    .filter(
      (summary) =>
        (!from || summary.event.start >= from) &&
        (!to || summary.event.start <= to) &&
        matchesSessionsFilter(summary, filter)
    )
    .sort(
      (a, b) =>
        b.event.start.localeCompare(a.event.start) ||
        (getSessionId(a) ?? '').localeCompare(getSessionId(b) ?? '')
    );
