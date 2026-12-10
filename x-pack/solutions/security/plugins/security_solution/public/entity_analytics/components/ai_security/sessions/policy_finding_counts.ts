/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { EvidenceSession } from '../../../../../common/entity_analytics/ai_security/groups/asset_evidence';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { SessionRecord } from './session_records';

/**
 * The session a policy finding is in. A Claude Code finding is in the conversation it names. An Elastic
 * Defend finding is keyed to a process, and is in the session whose launch process that is. A finding
 * in no such session is in none, and opens with its own evidence.
 */
export const findSessionOfFinding = (
  finding: PolicyFinding,
  records: readonly SessionRecord[]
): SessionRecord | undefined =>
  finding.conversationId
    ? records.find(({ vendorSessionId }) => vendorSessionId === finding.conversationId)
    : records.find(
        ({ processEntityId, hostId }) =>
          !!processEntityId &&
          processEntityId === finding.processEntityId &&
          (!finding.hostId || hostId === finding.hostId)
      );

/** The findings in a session or an inventory row: how many, and the newest, which the row's badge names. */
export interface FindingSummary {
  readonly count: number;
  readonly newest: PolicyFinding;
  /** The finding of the most severe policy here, the newest of them where severities are equal. A cell names this one. */
  readonly top: PolicyFinding;
  /** Every policy with a finding here, for a filter on the policy. */
  readonly policies: ReadonlySet<PolicyFinding['policyId']>;
}

export interface PolicyFindingCounts {
  /** Findings in each session, by the session's ID. */
  readonly bySession: ReadonlyMap<string, FindingSummary>;
  /** Findings in the sessions of each inventory row, by the row's key. */
  readonly byGroup: ReadonlyMap<string, FindingSummary>;
}

const SEVERITY_RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3, critical: 4 };
const severityOf = (finding: PolicyFinding): number =>
  SEVERITY_RANK[getPolicy(finding.policyId)?.severity ?? ''] ?? 0;
const isNewer = (a: PolicyFinding, b: PolicyFinding): boolean =>
  Date.parse(a.time ?? '') > Date.parse(b.time ?? '');

const add = (map: Map<string, FindingSummary>, key: string, finding: PolicyFinding) => {
  const known = map.get(key);
  map.set(key, {
    count: (known?.count ?? 0) + 1,
    newest:
      known && Date.parse(known.newest.time ?? '') >= Date.parse(finding.time ?? '')
        ? known.newest
        : finding,
    top:
      known &&
      (severityOf(known.top) > severityOf(finding) ||
        (severityOf(known.top) === severityOf(finding) && !isNewer(finding, known.top)))
        ? known.top
        : finding,
    policies: new Set([...(known?.policies ?? []), finding.policyId]),
  });
};

/** Count the findings still matching by the session and asset named in the source evidence. */
export const countPolicyFindings = (
  findings: readonly PolicyFinding[],
  sessionForFinding: (finding: PolicyFinding) => EvidenceSession | undefined
): PolicyFindingCounts => {
  const bySession = new Map<string, FindingSummary>();
  const byGroup = new Map<string, FindingSummary>();
  findings.forEach((finding) => {
    // A finding whose latest evaluation was a recovery is in no count.
    if (!finding.stillMatches) return;
    const session = sessionForFinding(finding);
    if (!session) return;
    add(bySession, session.sessionId, finding);
    if (session.assetKey) add(byGroup, session.assetKey, finding);
  });
  return { bySession, byGroup };
};
