/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory capture probe. Not product code.
 *
 * Turns one approved triage decision, the alerts it was built from and Alert Triage's verdict note
 * on each of them into the text and attributes of one Context Engine session memory. Pure: the step
 * does the reading and the writing. The text is what `poc_learn_from_triage_decision.js` wrote in the
 * learning probe, so dreaming sees the same memory whether a script or the approval wrote it.
 */

export const DECISION_MEMORY_SOURCE = 'alertzero.alert_triage.decision';
export const CONFLICTING_VERDICT_MEMORY_SOURCE = 'alertzero.alert_triage.conflicting_verdict';

/**
 * The alert fields the memory reports. The first three are the decision's own conditions for a
 * process pattern; the rest are what the triage model saw and named in its contributing factors,
 * and the host and user the alerts happened on.
 */
export const DECISION_MEMORY_EVIDENCE_FIELDS = [
  'process.executable',
  'process.code_signature.subject_name',
  'process.parent.executable',
  'process.command_line',
  'process.code_signature.trusted',
  'process.name',
  'process.parent.name',
  'host.name',
  'host.id',
  'user.name',
  'kibana.alert.severity',
] as const;

// Copied from the Alert Analysis classification prompt
// (src/platform/packages/shared/kbn-workflows/managed/definitions/alert_analysis/alert_analysis_workflow.yaml),
// which Alert Triage verdicts cite by gate name only.
const GATE_DEFINITIONS: Readonly<Record<string, string>> = {
  'Gate A':
    'High-confidence automated detection: an Elastic Defend ransomware or malicious_file detection is a true positive unless there is concrete evidence of a benign explanation.',
  'Gate B':
    'Corroborated attack chain: multiple related alerts with strong entity correlation form a coherent attack sequence, so true positive.',
  'Gate C':
    'Malicious observable evidence: the command line, process path or actor contains clear attack indicators, so true positive.',
  'Gate D':
    'Routine operational pattern: actor, action, arguments and signing authority collectively fit a plausible legitimate workflow with no anomalous indicators, so false positive.',
};

export interface DecisionAlert {
  id: string;
  source: Record<string, unknown>;
}

export interface Verdict {
  alertId: string;
  verdict?: string;
  confidence?: string;
  rationale: string;
  factors: string[];
}

/** One analyst approval of a decision, as Alert Triage's store step records it (trust probe). */
export interface DecisionApprovalRecord {
  investigation_id: string;
  proposal_id: string;
  approver?: string;
  decided_at: string;
  alert_count: number;
}

export interface StoredDecisionDocument {
  id: string;
  expires_at: string;
  attributes: {
    rule_id: string;
    rule_revision?: number;
    rule_name?: string;
    condition: string[];
    alert_count: number;
    approver?: string;
    decided_at: string;
    proposal_id: string;
    investigation_id: string;
    approved_via?: string;
    /** Every approval, oldest first. A decision stored without it was approved once. */
    approvals?: DecisionApprovalRecord[];
  };
}

export interface DecisionMemory {
  content: string;
  attributes: Record<string, string>;
}

const fieldValue = (source: Record<string, unknown>, field: string): unknown =>
  field in source
    ? source[field]
    : field
        .split('.')
        .reduce<unknown>(
          (value, part) =>
            typeof value === 'object' && value !== null
              ? (value as Record<string, unknown>)[part]
              : undefined,
          source
        );

/** Reads the verdict note Alert Triage writes on an alert. `undefined` for any other note. */
export const parseVerdictNote = (alertId: string, note: string): Verdict | undefined => {
  if (!note.includes('**Verdict:**')) return undefined;
  const verdict = note.match(/\*\*Verdict:\*\*\s*(\S+)/)?.[1];
  const confidence = note.match(/\*\*Confidence:\*\*\s*(\S+)/)?.[1];
  const [, afterConfidence = ''] = note.split(/\*\*Confidence:\*\*\s*\S+/);
  const [rationale = '', factorsBlock = ''] = afterConfidence.split('**Contributing factors**');
  const factors = factorsBlock
    .split('\n')
    .map((line) => line.replace(/^\s*-\s*/, '').trim())
    .filter(Boolean);
  return { alertId, verdict, confidence, rationale: rationale.trim(), factors };
};

/** Each evidence field with its distinct values and how many alerts had each. */
const summarizeFields = (alerts: readonly DecisionAlert[]) =>
  DECISION_MEMORY_EVIDENCE_FIELDS.map((field) => {
    const counts = new Map<string, number>();
    for (const { source } of alerts) {
      const value = fieldValue(source, field);
      if (value === undefined || value === null) continue;
      const key = String(value);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { field, values: [...counts.entries()] };
  }).filter(({ values }) => values.length > 0);

/** Identical verdicts are reported once, with the number of alerts that had them. */
const groupVerdicts = (verdicts: readonly Verdict[]) => {
  const groups = new Map<string, Verdict & { alerts: number }>();
  for (const verdict of verdicts) {
    const key = JSON.stringify([
      verdict.verdict,
      verdict.confidence,
      verdict.rationale,
      verdict.factors,
    ]);
    const group = groups.get(key) ?? { ...verdict, alerts: 0 };
    group.alerts += 1;
    groups.set(key, group);
  }
  return [...groups.values()];
};

const ruleLabelOf = ({ attributes }: StoredDecisionDocument): string =>
  `"${attributes.rule_name ?? ''}" (rule id ${attributes.rule_id}, revision ${
    attributes.rule_revision
  })`;

const fieldLinesOf = (alerts: readonly DecisionAlert[]): string[] =>
  summarizeFields(alerts).map(
    ({ field, values }) =>
      `- ${field}: ${values
        .map(([value, count]) => (values.length === 1 ? value : `${value} (${count} alerts)`))
        .join('; ')}`
  );

const verdictLinesOf = (verdicts: readonly Verdict[], alertCount: number): string[] =>
  groupVerdicts(verdicts).flatMap(({ verdict, confidence, rationale, factors, alerts: count }) => [
    `- ${count} of ${alertCount} alerts: verdict ${verdict}, confidence ${confidence}.`,
    `  Rationale: ${rationale}`,
    ...(factors.length > 0 ? [`  Contributing factors: ${factors.join('; ')}.`] : []),
  ]);

const gateLinesOf = (verdicts: readonly Verdict[]): string[] =>
  Object.keys(GATE_DEFINITIONS)
    .filter((gate) => verdicts.some(({ rationale }) => rationale.includes(gate)))
    .map(
      (gate) =>
        `${gate}, as Alert Triage's classification prompt defines it: ${GATE_DEFINITIONS[gate]}`
    );

const conditionLinesOf = ({ attributes }: StoredDecisionDocument): string[] => [
  `- rule: kibana.alert.rule.uuid = ${attributes.rule_id}, kibana.alert.rule.revision = ${attributes.rule_revision}`,
  ...attributes.condition.map((condition) => `- ${condition.replace('=', ' = ')}`),
];

const approvalsOf = ({ attributes }: StoredDecisionDocument): DecisionApprovalRecord[] =>
  attributes.approvals && attributes.approvals.length > 0
    ? attributes.approvals
    : [
        {
          investigation_id: attributes.investigation_id,
          proposal_id: attributes.proposal_id,
          ...(attributes.approver ? { approver: attributes.approver } : {}),
          decided_at: attributes.decided_at,
          alert_count: attributes.alert_count,
        },
      ];

const approvalLinesOf = (approvals: readonly DecisionApprovalRecord[]): string[] =>
  approvals.map(
    ({
      investigation_id: investigationId,
      proposal_id: proposalId,
      approver,
      decided_at: at,
      alert_count: count,
    }) =>
      `- Investigation ${investigationId}, proposal ${proposalId}: approved by ${
        approver ?? 'an analyst'
      } on ${at}, ${count} alerts closed.`
  );

const fieldsLine = (alertsIndex: string): string =>
  `The alerts are in index ${alertsIndex}. Fields: kibana.alert.rule.uuid, process.executable, process.code_signature.subject_name, process.code_signature.trusted, process.parent.executable, process.command_line, host.name, user.name, kibana.alert.severity, kibana.alert.workflow_status.`;

export const buildDecisionMemory = ({
  decision,
  alerts,
  verdicts,
  alertsIndex,
}: {
  decision: StoredDecisionDocument;
  alerts: readonly DecisionAlert[];
  verdicts: readonly Verdict[];
  alertsIndex: string;
}): DecisionMemory => {
  const { attributes } = decision;
  const approvals = approvalsOf(decision);

  const content = [
    `Analyst-approved Alert Triage decision: alerts of rule ${ruleLabelOf(
      decision
    )} that match one exact process pattern were closed as false positives.`,
    '',
    `Decision ${decision.id}: approved by ${attributes.approver ?? 'an analyst'} on ${
      attributes.decided_at
    }, expires ${decision.expires_at}. The analyst approved a grouped closure proposal (${
      attributes.proposal_id
    }), not each condition separately. ${
      attributes.alert_count
    } alerts were closed. The decision records no reason of its own.`,
    '',
    `Approvals of this decision, oldest first (${approvals.length}). Each is an analyst's approval of a closure proposal in an Alert Triage investigation over the alerts it closed. A re-approval replaces the decision, which keeps this list; the alerts and verdicts below are the latest approval's:`,
    ...approvalLinesOf(approvals),
    '',
    'The exact pattern the decision covers. All conditions must hold. Windows executable paths are compared case-insensitively, so the decision stores them lowercased; the signer is compared exactly:',
    ...conditionLinesOf(decision),
    'The decision covers no other rule, rule revision, executable, signer or parent process.',
    '',
    `What the ${alerts.length} approved alerts showed:`,
    ...fieldLinesOf(alerts),
    '',
    `Investigation ${attributes.investigation_id} (Alert Triage, one model call over the alerts):`,
    ...verdictLinesOf(verdicts, alerts.length),
    ...gateLinesOf(verdicts),
    '',
    fieldsLine(alertsIndex),
  ].join('\n');

  return {
    content,
    attributes: {
      source: DECISION_MEMORY_SOURCE,
      decision_id: decision.id,
      investigation_id: attributes.investigation_id,
      proposal_id: attributes.proposal_id,
      rule_id: attributes.rule_id,
      rule_revision: String(attributes.rule_revision),
      decided_at: attributes.decided_at,
      expires_at: decision.expires_at,
      ...(attributes.approved_via ? { approved_via: attributes.approved_via } : {}),
      approval_count: String(approvals.length),
      approval_investigation_ids: approvals
        .map(({ investigation_id: investigationId }) => investigationId)
        .join(','),
    },
  };
};

/**
 * The memory of Alert Triage's own true positive verdicts on alerts that match an approved
 * decision's exact pattern: evidence against what was learned from the approval.
 */
export const buildConflictingVerdictMemory = ({
  decision,
  alerts,
  verdicts,
  alertsIndex,
  classifiedAt,
  investigationId,
}: {
  decision: StoredDecisionDocument;
  alerts: readonly DecisionAlert[];
  verdicts: readonly Verdict[];
  alertsIndex: string;
  classifiedAt: string;
  investigationId?: string;
}): DecisionMemory => {
  const { attributes } = decision;
  const alertIds = alerts.map(({ id }) => id);

  const content = [
    `Alert Triage classified alerts that match an analyst-approved false positive pattern as true positives: alerts of rule ${ruleLabelOf(
      decision
    )}.`,
    '',
    `Decision ${decision.id} was approved by ${attributes.approver ?? 'an analyst'} on ${
      attributes.decided_at
    } and expires ${
      decision.expires_at
    }. It covers the alerts of the rule that match all of these conditions. Windows executable paths are compared case-insensitively; the signer is compared exactly:`,
    ...conditionLinesOf(decision),
    '',
    `On ${classifiedAt}, ${alerts.length} alert${alerts.length === 1 ? '' : 's'} of the rule that ${
      alerts.length === 1 ? 'matches' : 'match'
    } every condition of the decision ${
      alerts.length === 1 ? 'was' : 'were'
    } classified as true positive by Alert Triage (one model call; no analyst has confirmed the verdict)${
      investigationId ? `, in Investigation ${investigationId}` : ''
    }. Alert ids: ${alertIds.join(', ')}.`,
    ...verdictLinesOf(verdicts, alerts.length),
    ...gateLinesOf(verdicts),
    '',
    `What the ${alerts.length} true positive alert${alerts.length === 1 ? '' : 's'} showed:`,
    ...fieldLinesOf(alerts),
    '',
    "A true positive verdict on an alert of the pattern is evidence against the decision's approval. While an alert of the pattern carries a true positive or inconclusive verdict, Alert Triage stores no new decision for the pattern, and this decision closes no alert.",
    '',
    fieldsLine(alertsIndex),
  ].join('\n');

  return {
    content,
    attributes: {
      source: CONFLICTING_VERDICT_MEMORY_SOURCE,
      decision_id: decision.id,
      alert_ids: alertIds.join(','),
      verdict: 'true_positive',
      classified_at: classifiedAt,
      rule_id: attributes.rule_id,
      rule_revision: String(attributes.rule_revision),
      ...(investigationId ? { investigation_id: investigationId } : {}),
    },
  };
};
