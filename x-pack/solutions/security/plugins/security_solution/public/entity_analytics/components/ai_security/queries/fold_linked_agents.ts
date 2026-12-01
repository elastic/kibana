/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentRow } from '../types';

export interface AlertCount {
  readonly open: number;
  readonly recentCritical: number;
}

/**
 * Folds each row that entity resolution links to another agent row into its target, so a linked
 * pair is one row. The target shows the group's score, and keeps the linked rows for the Seen by
 * cell. A linked row whose target isn't listed stays a row of its own.
 */
export const foldLinkedAgents = (
  agents: readonly AgentRow[],
  alertCounts: ReadonlyMap<string, AlertCount>
): Array<AgentRow & { alertCount: number; recentCriticalAlertCount: number }> => {
  const byId = new Map(agents.map((agent) => [agent.entityId, agent]));
  const linked = new Map<string, AgentRow[]>();
  const folded = new Set<string>();
  for (const agent of agents) {
    if (agent.resolvedTo && agent.resolvedTo !== agent.entityId && byId.has(agent.resolvedTo)) {
      linked.set(agent.resolvedTo, [...(linked.get(agent.resolvedTo) ?? []), agent]);
      folded.add(agent.entityId);
    }
  }
  return agents
    .filter((agent) => !folded.has(agent.entityId))
    .map((agent) => {
      const members = [agent, ...(linked.get(agent.entityId) ?? [])];
      const sum = (key: keyof AlertCount) =>
        members.reduce(
          (total, member) => total + (alertCounts.get(member.entityId)?.[key] ?? 0),
          0
        );
      const hasGroup = members.length > 1 && agent.groupRiskScore !== undefined;
      return {
        ...agent,
        riskScore: hasGroup ? agent.groupRiskScore : agent.riskScore,
        riskLevel: hasGroup ? agent.groupRiskLevel : agent.riskLevel,
        linkedAgents: members.slice(1),
        accountEmails: Array.from(new Set(members.flatMap((member) => member.accountEmails))),
        dataSources: Array.from(new Set(members.flatMap((member) => member.dataSources))),
        alertCount: sum('open'),
        recentCriticalAlertCount: sum('recentCritical'),
      };
    });
};
