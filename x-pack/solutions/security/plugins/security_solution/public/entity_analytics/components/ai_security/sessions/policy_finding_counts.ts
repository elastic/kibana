/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getSessionGroup } from './agent_groups';
import type { SessionRecord } from './session_records';

/**
 * The session a policy finding is in. A Claude Code finding is in the conversation it names. An Elastic Defend
 * finding is keyed to a process: the session's own launch, or else a process the tool started, which no
 * session record names. That one is placed by inference, in the one session of the same tool on the same
 * host that was running when it started. Two such sessions, or none, and the finding is in no session.
 */
export const findSessionOfFinding = (
  finding: PolicyFinding,
  records: readonly SessionRecord[]
): SessionRecord | undefined => {
  if (finding.conversationId) {
    return records.find(({ vendorSessionId }) => vendorSessionId === finding.conversationId);
  }
  const launch = records.find(
    ({ processEntityId, hostId }) =>
      !!processEntityId &&
      processEntityId === finding.processEntityId &&
      (!finding.hostId || hostId === finding.hostId)
  );
  if (launch || !finding.hostId || !finding.tool || !finding.time) return launch;
  const at = Date.parse(finding.time);
  const running = records.filter(
    ({ hostId, agentName, start, end }) =>
      hostId === finding.hostId &&
      agentName === finding.tool &&
      Date.parse(start) <= at &&
      at <= Date.parse(end ?? start) + RUNNING_SLACK_MS
  );
  return running.length === 1 ? running[0] : undefined;
};

/** A session's end is the last event seen, so a process that started with the last event is still inside it. */
const RUNNING_SLACK_MS = 5000;

export interface PolicyFindingCounts {
  /** Findings in each session, by the session's ID. */
  readonly bySession: ReadonlyMap<string, number>;
  /** Findings in the sessions of each inventory row, by the row's key. */
  readonly byGroup: ReadonlyMap<string, number>;
}

/** One pass over the findings the page already loaded. A finding in no session the page lists is counted nowhere. */
export const countPolicyFindings = (
  findings: readonly PolicyFinding[],
  records: readonly SessionRecord[]
): PolicyFindingCounts => {
  const bySession = new Map<string, number>();
  const byGroup = new Map<string, number>();
  findings.forEach((finding) => {
    const record = findSessionOfFinding(finding, records);
    if (!record) return;
    bySession.set(record.id, (bySession.get(record.id) ?? 0) + 1);
    const group = getSessionGroup(record);
    if (group) byGroup.set(group.key, (byGroup.get(group.key) ?? 0) + 1);
  });
  return { bySession, byGroup };
};
