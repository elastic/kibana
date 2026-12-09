/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getAgentGroup,
  type AgentGroup,
} from '../../../../../common/entity_analytics/ai_security/groups/agent_group';
import type { SessionKind } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { AgentGroupRow } from '../types';
import type { GroupAlertCounts } from './agent_alerts';
import { isUnattended, type SessionRecord } from './session_records';

/** The grouping a session belongs to, from the session alone. Nothing here reads Entity Store. */
export const getSessionGroup = (session: SessionRecord): AgentGroup | undefined =>
  getAgentGroup({
    toolName: session.agentName,
    agentId: session.agentId,
    requesterEmail: session.requesterEmail,
    hostId: session.hostId,
    userName: session.userName,
  });

const NO_ALERTS: GroupAlertCounts = { open: 0, recentSevere: 0 };

/**
 * One row per grouping, most recently active first. Counts stay per kind of session.
 */
export const buildAgentGroups = (
  sessions: readonly SessionRecord[],
  alertCounts: ReadonlyMap<string, GroupAlertCounts>
): AgentGroupRow[] => {
  const rows = new Map<string, AgentGroupRow>();
  sessions.forEach((session) => {
    const group = getSessionGroup(session);
    if (!group) return;
    const known = rows.get(group.key);
    const alerts = alertCounts.get(group.key) ?? NO_ALERTS;
    const last = [known?.lastSeen, session.end ?? session.start].filter(Boolean).sort().pop();
    const machines =
      session.hostId && !known?.machines.some(({ hostId }) => hostId === session.hostId)
        ? [...(known?.machines ?? []), { hostId: session.hostId, hostName: session.hostName }]
        : (known?.machines ?? []);
    rows.set(group.key, {
      ...group,
      toolName: session.agentName,
      agentId: session.agentId,
      accountEmail: session.requesterEmail?.toLowerCase(),
      // An install is one machine and one OS user, so they are on the row. An account or a hosted agent has no single machine.
      ...(group.kind === 'install' && {
        hostId: session.hostId,
        hostName: session.hostName,
        userName: session.userName,
      }),
      mockOnly: (known ? known.mockOnly : true) && !!session.isMock,
      sources: [...new Set([...(known?.sources ?? []), ...session.sources])],
      lastSeen: last,
      counts: { ...known?.counts, [session.kind]: (known?.counts[session.kind] ?? 0) + 1 },
      unattendedSessions: (known?.unattendedSessions ?? 0) + (isUnattended(session) ? 1 : 0),
      machines,
      openAlerts: alerts.open,
      recentSevereAlerts: alerts.recentSevere,
    });
  });
  return [...rows.values()].sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''));
};

/** Counts of sessions by kind as one line per kind, so kinds are never added together. */
export const getKindCounts = (
  counts: Readonly<Partial<Record<SessionKind, number>>>
): Array<{ kind: SessionKind; count: number }> =>
  (Object.entries(counts) as Array<[SessionKind, number]>)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => ({ kind, count }));
