/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { getShortRuleName } from '../components/detection_badge';
import { findingEvidence, shortenCommand } from '../inventory/where_to_investigate';
import type { SessionListRow } from './build_session_list';
import { severityRank } from './build_session_list';
import type { FindingSummary } from './policy_finding_counts';

/** What the Detection cell of a row names: the top detection of either kind, and how many more there are. */
export interface RowDetection {
  readonly kind: 'alert' | 'finding';
  /** As a lead names it. */
  readonly name: string;
  readonly severity?: string;
  /** What was done, for the code line: the command, or the tool or connector action. */
  readonly evidence?: string;
  readonly alerts: number;
  readonly findings: number;
  /** The detections other than the one named, of both kinds. */
  readonly more: number;
}

/**
 * The top detection of a conversation by severity, an alert or a policy finding that still matches. Of equal severity a
 * policy finding comes first, as in every list that holds both.
 */
export const getRowDetection = (
  { detection }: SessionListRow,
  findings?: FindingSummary
): RowDetection | undefined => {
  const alerts = detection?.alertCount ?? 0;
  const findingCount = findings?.count ?? 0;
  if (!detection && !findings) return undefined;
  const policy = findings ? getPolicy(findings.top.policyId) : undefined;
  const findingWins =
    !!findings &&
    (!detection || severityRank(policy?.severity) >= severityRank(detection.severity));
  const counts = { alerts, findings: findingCount, more: alerts + findingCount - 1 };
  if (findingWins && findings) {
    const evidence = findingEvidence(findings.top);
    return {
      kind: 'finding',
      name: policy?.name ?? findings.top.policyId,
      severity: policy?.severity,
      evidence: evidence?.isCommand ? shortenCommand(evidence.text) : evidence?.text,
      ...counts,
    };
  }
  return detection
    ? {
        kind: 'alert',
        name: detection.eventRuleName ?? getShortRuleName(detection.rule),
        severity: detection.severity,
        evidence: detection.evidence ? shortenCommand(detection.evidence) : undefined,
        ...counts,
      }
    : undefined;
};
