/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type {
  InventoryFindingSession,
  PlacedSessions,
} from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import { rankSessionAlerts } from '../activity/notable_session';
import type { AgentGroupRow } from '../types';
import type { ReviewAlert, SessionListRow } from '../sessions/build_session_list';
import { getAgentDisplayName } from '../utils';
import { placeInventoryAlerts } from './inventory_rows';

export const LEADS_MAX = 4;

const SEVERITY_RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3, critical: 4 };
export const severityRank = (severity: string | undefined): number =>
  SEVERITY_RANK[severity?.toLowerCase() ?? ''] ?? 0;

/** One rule or policy that put an action on the list. */
export interface LeadReason {
  readonly kind: 'alert' | 'policy';
  /** The rule's name, or the policy's. */
  readonly name: string;
  readonly severity: string;
  /** For a policy: how many actions in the window it still matches. */
  readonly matches?: number;
}

/** The alert row or the finding that identifies the exact action to open. */
export type LeadTarget =
  | { readonly kind: 'finding'; readonly finding: PolicyFinding }
  | { readonly kind: 'session'; readonly row: SessionListRow };

export interface Lead {
  readonly key: string;
  /**
   * What happened, in plain words, from the alert's or the finding's own fields: the command that ran, or the call
   * and the account it went through. Absent when the source recorded nothing to say. The rule or policy name is
   * `reasons`, shown under it.
   */
  readonly what?: string;
  readonly reasons: readonly LeadReason[];
  /** The highest severity among the reasons. */
  readonly severity: string;
  /** The AI tool, by the name its source gives it, for its icon. */
  readonly tool: string;
  /** The tool, then the person or recorded account, then the machine. */
  readonly subject: readonly string[];
  readonly when: string;
  readonly isMock: boolean;
  readonly target: LeadTarget;
}

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.lead';
const CALL_THROUGH = (call: string, account: string) =>
  i18n.translate(`${ID}.callThrough`, {
    defaultMessage: '{call} through {account}',
    values: { call, account },
  });
const LAUNCHED_THROUGH = (tool: string, account: string) =>
  i18n.translate(`${ID}.launchedThrough`, {
    defaultMessage: '{tool} launched through {account}',
    values: { tool, account },
  });
const LAUNCHED_ON = (tool: string, machine: string) =>
  i18n.translate(`${ID}.launchedOn`, {
    defaultMessage: '{tool} launched on {machine}',
    values: { tool, machine },
  });
const CALL = (name: string) =>
  i18n.translate(`${ID}.call`, { defaultMessage: '{name} call', values: { name } });

/** What a finding says happened, from the fields the source recorded for the action. */
export const findingWhat = (finding: PolicyFinding): string | undefined => {
  const tool = getAgentDisplayName(finding.tool ?? 'claude_code');
  if (finding.source === 'claude_code') {
    const call = CALL(finding.toolName ?? 'Tool');
    return finding.account ? CALL_THROUGH(call, finding.account) : call;
  }
  const machine = finding.hostName ?? finding.hostId;
  if (finding.account) return LAUNCHED_THROUGH(tool, finding.account);
  return machine ? LAUNCHED_ON(tool, machine) : undefined;
};

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

const findingSubject = (
  finding: PolicyFinding,
  groupsByKey: ReadonlyMap<string, AgentGroupRow>
): string[] => {
  const tool = finding.tool ?? 'claude_code';
  const person = finding.account
    ? groupsByKey.get(`account|${tool}|${finding.account.toLowerCase()}`)?.person?.name
    : undefined;
  return [
    getAgentDisplayName(tool),
    person ?? finding.account ?? '',
    finding.hostName ?? finding.hostId ?? '',
  ].filter(Boolean);
};

/**
 * The leads for the opening screen: up to four actions to look at first. An action is an open Security
 * alert, or a policy finding that still matches. One action that two policies matched is one lead with both
 * reasons. The highest severity comes first and the newest first within a severity, preferring a rule or
 * policy not yet shown, then filling from repeats. A finding that no longer matches is never a lead.
 */
export const buildLeads = ({
  findings,
  alerts,
  alertSessions,
  groupsByKey,
  includeMock,
  sessionForFinding,
  max = LEADS_MAX,
}: {
  findings: readonly PolicyFinding[];
  alerts: readonly ReviewAlert[];
  alertSessions: PlacedSessions | undefined;
  groupsByKey: ReadonlyMap<string, AgentGroupRow>;
  includeMock: boolean;
  sessionForFinding: (finding: PolicyFinding) => InventoryFindingSession | undefined;
  max?: number;
}): Lead[] => {
  const matching = findings.filter(({ stillMatches }) => stillMatches);
  const matchesOf = new Map<string, number>();
  matching.forEach(({ policyId }) => matchesOf.set(policyId, (matchesOf.get(policyId) ?? 0) + 1));

  // A finding is its action: the same key under two policies is one action.
  const byAction = new Map<string, PolicyFinding[]>();
  matching.forEach((finding) =>
    byAction.set(finding.actionKey, [...(byAction.get(finding.actionKey) ?? []), finding])
  );
  const fromFindings = [...byAction.entries()].map(([actionKey, group]): Lead => {
    const reasons = group
      .map(
        ({ policyId }): LeadReason => ({
          kind: 'policy',
          name: getPolicy(policyId)?.name ?? policyId,
          severity: getPolicy(policyId)?.severity ?? 'low',
          matches: matchesOf.get(policyId),
        })
      )
      .sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
    const [first] = group;
    const session = sessionForFinding(first);
    return {
      key: `finding|${actionKey}`,
      what: findingWhat(first),
      reasons,
      severity: reasons[0].severity,
      tool: first.tool ?? 'claude_code',
      subject: findingSubject(first, groupsByKey),
      when: first.time ?? '',
      isMock: !!session?.isMock,
      target: { kind: 'finding', finding: first },
    };
  });

  const alertsBySession = placeInventoryAlerts(alerts, alertSessions);
  const fromAlerts = [...alertsBySession.values()].flatMap((placed): Lead[] => {
    const ranked = rankSessionAlerts(
      placed.map(({ id }) => id),
      placed
    ).alerts;
    const open = ranked.filter(({ workflowStatus }) => workflowStatus !== 'closed');
    const [top] = open;
    const match = top && alertSessions?.[top.id];
    if (!match) return [];
    const group = match.assetKey && groupsByKey.get(match.assetKey);
    const row: SessionListRow = {
      session: {
        id: match.sessionId,
        start: match.start,
        agentName: match.toolName,
        kind: match.kind,
        sources: match.sources,
        isMock: match.isMock,
        requesterEmail: match.requesterEmail,
        hostId: match.hostId,
        hostName: match.hostName,
      },
      detection: {
        alertId: top.id,
        rule: top.ruleName ?? '',
        severity: top.severity,
        evidence: placed.find(({ id }) => id === top.id)?.evidence,
        riskScore: top.riskScore,
        alertCount: ranked.length,
        openAlerts: open.length,
      },
    };
    return [
      {
        key: `alert|${top.id}`,
        what: row.detection?.evidence,
        reasons: [{ kind: 'alert', name: top.ruleName ?? '', severity: top.severity ?? '' }],
        severity: top.severity ?? '',
        tool: match.toolName,
        subject: [
          getAgentDisplayName(match.toolName),
          (group ? group.person?.name : undefined) ?? match.requesterEmail ?? '',
          match.hostName ?? match.hostId ?? '',
        ].filter(Boolean),
        when: match.start,
        isMock: match.isMock,
        target: { kind: 'session', row },
      },
    ];
  });

  const ordered = [...fromFindings, ...fromAlerts]
    .filter(({ isMock }) => includeMock || !isMock)
    .sort(
      (a, b) =>
        severityRank(b.severity) - severityRank(a.severity) ||
        b.when.localeCompare(a.when) ||
        a.key.localeCompare(b.key)
    );

  // Prefer a rule or policy not yet shown, then fill from the repeats, in the same order.
  const shown = new Set<string>();
  const first: Lead[] = [];
  const rest: Lead[] = [];
  ordered.forEach((lead) => {
    const names = lead.reasons.map(({ name }) => name);
    if (first.length < max && names.some((name) => !shown.has(name))) {
      names.forEach((name) => shown.add(name));
      first.push(lead);
    } else {
      rest.push(lead);
    }
  });
  return [...first, ...rest.slice(0, Math.max(0, max - first.length))].slice(0, max);
};

/** Names across the reasons, for the title when a lead has more than one. */
export const leadTitle = (lead: Lead): string => unique(lead.reasons.map(({ name }) => name))[0];
