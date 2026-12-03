/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { SessionListRow } from '../sessions/build_session_list';

export const NEEDS_REVIEW_MAX = 5;

/** One action that needs a look: a policy finding, or an open high or critical Security alert in a session. */
export type NeedsReviewItem =
  | {
      readonly kind: 'finding';
      readonly key: string;
      readonly title: string;
      readonly detail: string;
      readonly when?: string;
      readonly isMock: boolean;
      readonly finding: PolicyFinding;
    }
  | {
      readonly kind: 'alert';
      readonly key: string;
      readonly title: string;
      readonly detail: string;
      readonly when: string;
      readonly isMock: boolean;
      readonly row: SessionListRow;
    };

const SEVERE = new Set(['high', 'critical']);

const toolOf = (finding: PolicyFinding): string => finding.toolName ?? finding.tool ?? 'An AI tool';

/** What happened, in plain words, for a finding. */
export const describeFinding = (finding: PolicyFinding): string => {
  const through = finding.account ? ` through ${finding.account}` : '';
  switch (finding.policyId) {
    case 'tool-not-approved':
      return `${toolOf(finding)} ran on ${
        finding.hostName ?? 'a machine'
      } and is not on the approved list`;
    case 'launch-outside-domain':
      return `${toolOf(finding)} was launched${through}, outside the approved domains`;
    default:
      return `${toolOf(finding)} ran a tool call${through}, outside the approved domains`;
  }
};

/**
 * Up to five actions that need review, newest first: policy findings, and sessions with an open high or
 * critical alert. Mock records are left out unless asked for.
 */
export const buildNeedsReview = ({
  findings,
  sessions,
  includeMock,
}: {
  findings: readonly PolicyFinding[];
  sessions: readonly SessionListRow[];
  includeMock: boolean;
}): NeedsReviewItem[] => {
  const fromFindings = findings.map(
    (finding): NeedsReviewItem => ({
      kind: 'finding',
      key: `finding|${finding.policyId}|${finding.actionKey}`,
      title: describeFinding(finding),
      detail: [
        getPolicy(finding.policyId)?.name,
        `revision ${finding.revision}`,
        finding.callId ? `call ${finding.callId}` : undefined,
      ]
        .filter(Boolean)
        .join(', '),
      when: finding.time,
      isMock: false,
      finding,
    })
  );
  const fromAlerts = sessions.flatMap((row): NeedsReviewItem[] =>
    row.detection &&
    row.detection.alertId &&
    row.detection.openAlerts > 0 &&
    SEVERE.has(row.detection.severity?.toLowerCase() ?? '')
      ? [
          {
            kind: 'alert',
            key: `alert|${row.detection.alertId}`,
            title: row.detection.evidence ?? row.detection.rule,
            detail: row.detection.rule,
            when: row.session.start,
            isMock: !!row.session.isMock,
            row,
          },
        ]
      : []
  );
  return [...fromFindings, ...fromAlerts]
    .filter(({ isMock }) => includeMock || !isMock)
    .sort((a, b) => (b.when ?? '').localeCompare(a.when ?? ''))
    .slice(0, NEEDS_REVIEW_MAX);
};
