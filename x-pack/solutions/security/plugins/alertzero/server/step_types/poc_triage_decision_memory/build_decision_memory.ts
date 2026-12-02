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
  const ruleLabel = `"${attributes.rule_name ?? ''}" (rule id ${attributes.rule_id}, revision ${
    attributes.rule_revision
  })`;
  const fieldLines = summarizeFields(alerts).map(
    ({ field, values }) =>
      `- ${field}: ${values
        .map(([value, count]) => (values.length === 1 ? value : `${value} (${count} alerts)`))
        .join('; ')}`
  );
  const verdictLines = groupVerdicts(verdicts).flatMap(
    ({ verdict, confidence, rationale, factors, alerts: count }) => [
      `- ${count} of ${alerts.length} alerts: verdict ${verdict}, confidence ${confidence}.`,
      `  Rationale: ${rationale}`,
      ...(factors.length > 0 ? [`  Contributing factors: ${factors.join('; ')}.`] : []),
    ]
  );
  const gates = Object.keys(GATE_DEFINITIONS).filter((gate) =>
    verdicts.some(({ rationale }) => rationale.includes(gate))
  );

  const content = [
    `Analyst-approved Alert Triage decision: alerts of rule ${ruleLabel} that match one exact process pattern were closed as false positives.`,
    '',
    `Decision ${decision.id}: approved by ${attributes.approver ?? 'an analyst'} on ${
      attributes.decided_at
    }, expires ${decision.expires_at}. The analyst approved a grouped closure proposal (${
      attributes.proposal_id
    }), not each condition separately. ${
      attributes.alert_count
    } alerts were closed. The decision records no reason of its own.`,
    '',
    'The exact pattern the decision covers. All conditions must hold. Windows executable paths are compared case-insensitively, so the decision stores them lowercased; the signer is compared exactly:',
    `- rule: kibana.alert.rule.uuid = ${attributes.rule_id}, kibana.alert.rule.revision = ${attributes.rule_revision}`,
    ...attributes.condition.map((condition) => `- ${condition.replace('=', ' = ')}`),
    'The decision covers no other rule, rule revision, executable, signer or parent process.',
    '',
    `What the ${alerts.length} approved alerts showed:`,
    ...fieldLines,
    '',
    `Investigation ${attributes.investigation_id} (Alert Triage, one model call over the alerts):`,
    ...verdictLines,
    ...gates.map(
      (gate) =>
        `${gate}, as Alert Triage's classification prompt defines it: ${GATE_DEFINITIONS[gate]}`
    ),
    '',
    `The alerts are in index ${alertsIndex}. Fields: kibana.alert.rule.uuid, process.executable, process.code_signature.subject_name, process.code_signature.trusted, process.parent.executable, process.command_line, host.name, user.name, kibana.alert.severity, kibana.alert.workflow_status.`,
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
    },
  };
};
