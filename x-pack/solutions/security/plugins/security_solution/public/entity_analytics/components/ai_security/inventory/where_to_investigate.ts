/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type {
  InventoryFindingSession,
  PlacedSessions,
} from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import { rankSessionAlerts } from '../activity/notable_session';
import type { AgentGroupRow } from '../types';
import type { ReviewAlert, SessionListRow } from '../sessions/build_session_list';
import { getShortRuleName } from '../components/detection_badge';
import { shortenCommand } from '../utils';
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
   * The detection's name: for an alert whose own event names one, that name, else the rule's short name. For a
   * policy finding, the policy's name.
   */
  readonly title: string;
  readonly reasons: readonly LeadReason[];
  /** The highest severity among the reasons. */
  readonly severity: string;
  /** The AI tool, by the name its source gives it, for its icon. */
  readonly tool: string;
  /** Whose it is: the user Entity Store has, else the account as the source recorded it. */
  readonly who?: { readonly name: string; readonly isUser: boolean; readonly risk?: number };
  readonly machine?: string;
  /**
   * What was done, for the third line: the command, or for a tool call with no command the tool's name. The text is
   * the whole of it, and the panel shortens a command.
   */
  readonly evidence?: { readonly text: string; readonly isCommand: boolean };
  readonly when: string;
  readonly isMock: boolean;
  readonly target: LeadTarget;
}

export { shortenCommand };

const findingWho = (
  finding: PolicyFinding,
  groupsByKey: ReadonlyMap<string, AgentGroupRow>
): Lead['who'] => {
  if (!finding.account) return undefined;
  const group = groupsByKey.get(
    `account|${finding.tool ?? 'claude_code'}|${finding.account.toLowerCase()}`
  );
  return group?.person
    ? { name: group.person.name, isUser: true, risk: group.personRisk?.score }
    : { name: finding.account, isUser: false };
};

/**
 * What a finding says was done: the tool's name for a call, and for a launch its command line, else the program. A
 * launch's command line is there where the policy's query keeps it.
 */
export const findingEvidence = (finding: PolicyFinding): Lead['evidence'] => {
  if (finding.source === 'claude_code') {
    // A call through an MCP server names the server beside the tool.
    return finding.toolName
      ? {
          text: finding.mcpServer ? `${finding.toolName} (${finding.mcpServer})` : finding.toolName,
          isCommand: false,
        }
      : undefined;
  }
  if (finding.source === 'chatgpt_enterprise') {
    return finding.connectorAction
      ? { text: finding.connectorAction, isCommand: false }
      : undefined;
  }
  const launched = finding.commandLine ?? finding.executable;
  return launched ? { text: shortenCommand(launched), isCommand: true } : undefined;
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
      title: reasons[0].name,
      reasons,
      severity: reasons[0].severity,
      tool: first.tool ?? 'claude_code',
      who: findingWho(first, groupsByKey),
      machine: first.hostName ?? first.hostId,
      evidence: findingEvidence(first),
      when: first.time ?? '',
      isMock: !!session?.isMock || !!first.isMock,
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
    const group = match.assetKey ? groupsByKey.get(match.assetKey) : undefined;
    const eventRuleName = placed.find(({ id }) => id === top.id)?.eventRuleName;
    const title = eventRuleName ?? getShortRuleName(top.ruleName ?? '');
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
        eventRuleName,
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
        title,
        // The rule that raised the alert is what "a rule not yet shown" counts, so a wide rule's alerts don't crowd the list.
        reasons: [{ kind: 'alert', name: top.ruleName ?? '', severity: top.severity ?? '' }],
        severity: top.severity ?? '',
        tool: match.toolName,
        who: group?.person
          ? { name: group.person.name, isUser: true, risk: group.personRisk?.score }
          : match.requesterEmail
          ? { name: match.requesterEmail, isUser: false }
          : undefined,
        machine: match.hostName ?? match.hostId,
        evidence: row.detection?.evidence
          ? { text: row.detection.evidence, isCommand: true }
          : undefined,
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

/** The lead's title: the detection's name. */
export const leadTitle = (lead: Lead): string => lead.title;
