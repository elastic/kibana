#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory learning probe. Not product code.
 *
 * Turns one analyst-approved Alert Triage decision, and the investigation behind it, into one
 * Context Engine session memory for a POC AI index, so that dreaming can learn from it. Nothing in
 * the product moves a decision into memory today; this script is that missing step.
 *
 * It only reads AlertZero state:
 *   - the decision, from `.ai-index-idx-security-triage-decisions` (read by id, never written);
 *   - the Investigation the decision names (`attributes.investigation_id`), an Agent Builder
 *     conversation, through its public API;
 *   - the alerts the decision was built from: the alerts that carry both the Investigation tag and
 *     the decision's strict key tag;
 *   - the verdict note Alert Triage wrote on each of those alerts.
 * and writes one memory through Context Engine's public `_remember` route.
 *
 * One decision is one memory. A second run for the same decision revises that memory (same id), so
 * dreaming sees the same source again rather than new evidence. `--new-memory` skips the lookup and
 * always writes a new memory, to show what happens without that rule.
 *
 * Usage:
 *   node x-pack/solutions/security/plugins/alertzero/scripts/poc_learn_from_triage_decision.js \
 *     --decision fp-decision-<hash> [options]
 *
 *   --decision   Decision id (required)
 *   --ai-index   AI index dreaming promotes the memory into (default: security-shared-memory-poc)
 *   --space      Kibana space id (default: default)
 *   --kibana     Kibana base URL, with its base path (default: http://localhost:5601/kbn)
 *   --es         Elasticsearch base URL (default: http://localhost:9200)
 *   --new-memory Always write a new memory instead of revising the decision's memory
 *   --dry-run    Print the memory and write nothing
 *
 * Local stacks only: it uses the development login (`ES_USERNAME` / `ES_PASSWORD`, default
 * elastic / changeme) for both Elasticsearch and Kibana.
 */

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const DECISION_ID = flag('--decision', '');
const AI_INDEX = flag('--ai-index', 'security-shared-memory-poc');
const SPACE = flag('--space', 'default');
const KIBANA_URL = flag('--kibana', 'http://localhost:5601/kbn');
const ES_URL = flag('--es', 'http://localhost:9200');
const NEW_MEMORY = args.includes('--new-memory');
const DRY_RUN = args.includes('--dry-run');

const DECISIONS_INDEX = '.ai-index-idx-security-triage-decisions';
const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';
const ALERTS_INDEX = `.alerts-security.alerts-${SPACE}`;
const SPACE_PREFIX = SPACE === 'default' ? '' : `/s/${SPACE}`;
const AUTH = `Basic ${Buffer.from(
  `${process.env.ES_USERNAME ?? 'elastic'}:${process.env.ES_PASSWORD ?? 'changeme'}`
).toString('base64')}`;
const MEMORY_SOURCE = 'alertzero.alert_triage.decision';

// The alert fields the memory reports. The first three are the decision's own conditions for a
// process pattern; the rest are what the triage model saw and named in its contributing factors.
const EVIDENCE_FIELDS = [
  'process.executable',
  'process.code_signature.subject_name',
  'process.parent.executable',
  'process.command_line',
  'process.code_signature.trusted',
  'process.name',
  'process.parent.name',
  'user.name',
  'kibana.alert.severity',
];

// Copied from the Alert Analysis classification prompt
// (src/platform/packages/shared/kbn-workflows/managed/definitions/alert_analysis/alert_analysis_workflow.yaml),
// which Alert Triage verdicts cite by gate name only.
const GATE_DEFINITIONS = {
  'Gate A':
    'High-confidence automated detection: an Elastic Defend ransomware or malicious_file detection is a true positive unless there is concrete evidence of a benign explanation.',
  'Gate B':
    'Corroborated attack chain: multiple related alerts with strong entity correlation form a coherent attack sequence, so true positive.',
  'Gate C':
    'Malicious observable evidence: the command line, process path or actor contains clear attack indicators, so true positive.',
  'Gate D':
    'Routine operational pattern: actor, action, arguments and signing authority collectively fit a plausible legitimate workflow with no anomalous indicators, so false positive.',
};

const request = async (url, { method = 'GET', body, headers = {} } = {}) => {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: AUTH,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(`${method} ${url} -> ${response.status}: ${text.slice(0, 500)}`);
  }
  return json;
};

const es = (path, options) => request(`${ES_URL}${path}`, options);

const kibana = (path, { version = '2023-10-31', ...options } = {}) =>
  request(`${KIBANA_URL}${SPACE_PREFIX}${path}`, {
    ...options,
    headers: {
      'kbn-xsrf': 'poc',
      'x-elastic-internal-origin': 'kibana',
      'elastic-api-version': version,
      ...options.headers,
    },
  });

const readDecision = async () => {
  const { _source: decision } = await es(`/${DECISIONS_INDEX}/_doc/${DECISION_ID}`);
  if (decision?.type !== 'security.fp_decision') {
    throw new Error(`${DECISION_ID} is not an Alert Triage decision`);
  }
  if (decision.attributes?.decision !== 'false_positive') {
    throw new Error(`${DECISION_ID} is a ${decision.attributes?.decision}, not an approval`);
  }
  const lifecycle = decision.governance?.lifecycle?.status;
  if (lifecycle !== undefined && lifecycle !== 'active') {
    throw new Error(`${DECISION_ID} is ${lifecycle}`);
  }
  if (!(Date.parse(decision.expires_at) > Date.now())) {
    throw new Error(`${DECISION_ID} expired on ${decision.expires_at}`);
  }
  if (decision.attributes.space_id !== SPACE) {
    throw new Error(`${DECISION_ID} belongs to space ${decision.attributes.space_id}`);
  }
  return decision;
};

const stripMarkdownLinks = (text) =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const readInvestigation = async (investigationId) => {
  const conversation = await kibana(`/api/agent_builder/conversations/${investigationId}`);
  const messages = (conversation.events ?? [])
    .filter(({ type }) => type === 'user_message')
    .map(({ data }) => stripMarkdownLinks(String(data?.message ?? '')))
    .filter(Boolean);
  // The summary is left out: it is written when the review starts and is not refreshed when the
  // proposal is decided, so it can contradict the decision.
  return {
    title: conversation.title,
    status: conversation.metadata?.status,
    closeReason: conversation.metadata?.close_reason,
    rounds: (conversation.rounds ?? []).length,
    messages,
  };
};

const readDecisionAlerts = async ({ investigationId, keyHash }) => {
  const { hits } = await es(`/${ALERTS_INDEX}/_search`, {
    method: 'POST',
    body: {
      size: 1000,
      _source: ['kibana.alert.uuid', 'host.name', ...EVIDENCE_FIELDS],
      query: {
        bool: {
          filter: [
            {
              term: { 'kibana.alert.workflow_tags': `az:triage_investigation:${investigationId}` },
            },
            { term: { 'kibana.alert.workflow_tags': `az:triage_strict_key:${keyHash}` } },
          ],
        },
      },
    },
  });
  return hits.hits.map(({ _id, _source }) => ({ id: _id, source: _source }));
};

const fieldValue = (source, field) =>
  source[field] ??
  field.split('.').reduce((value, part) => (value == null ? undefined : value[part]), source);

/** Each evidence field with its distinct values and how many alerts had each. */
const summarizeFields = (alerts) =>
  EVIDENCE_FIELDS.map((field) => {
    const counts = new Map();
    for (const { source } of alerts) {
      const value = fieldValue(source, field);
      if (value === undefined) continue;
      const key = String(value);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { field, values: [...counts.entries()] };
  }).filter(({ values }) => values.length > 0);

const parseVerdictNote = (note) => {
  const verdict = note.match(/\*\*Verdict:\*\*\s*(\S+)/)?.[1];
  const confidence = note.match(/\*\*Confidence:\*\*\s*(\S+)/)?.[1];
  const [, afterConfidence = ''] = note.split(/\*\*Confidence:\*\*\s*\S+/);
  const [rationale = '', factorsBlock = ''] = afterConfidence.split('**Contributing factors**');
  const factors = factorsBlock
    .split('\n')
    .map((line) => line.replace(/^\s*-\s*/, '').trim())
    .filter(Boolean);
  return { verdict, confidence, rationale: rationale.trim(), factors };
};

const readVerdictNotes = async (alertIds) => {
  if (alertIds.length === 0) return [];
  const query = alertIds.map((id) => `documentIds=${encodeURIComponent(id)}`).join('&');
  const { notes = [] } = await kibana(`/api/note?${query}`);
  return notes
    .filter(({ note }) => typeof note === 'string' && note.includes('**Verdict:**'))
    .map(({ eventId, note }) => ({ alertId: eventId, ...parseVerdictNote(note) }));
};

/** Identical verdicts are reported once, with the number of alerts that had them. */
const groupVerdicts = (verdicts) => {
  const groups = new Map();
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

const citedGates = (texts) =>
  Object.keys(GATE_DEFINITIONS).filter((gate) => texts.some((text) => text.includes(gate)));

const buildMemory = ({ decision, investigation, alerts, verdicts }) => {
  const { attributes: decisionAttributes } = decision;
  const ruleLabel = `"${decisionAttributes.rule_name}" (rule id ${decisionAttributes.rule_id}, revision ${decisionAttributes.rule_revision})`;
  const hosts = new Set(alerts.map(({ source }) => fieldValue(source, 'host.name'))).size;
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
  const gates = citedGates(verdicts.map(({ rationale }) => rationale));

  const content = [
    `Analyst-approved Alert Triage decision: alerts of rule ${ruleLabel} that match one exact process pattern were closed as false positives.`,
    '',
    `Decision ${decision.id}: approved by ${decisionAttributes.approver} on ${decisionAttributes.decided_at}, expires ${decision.expires_at}. The analyst approved a grouped closure proposal (${decisionAttributes.proposal_id}), not each condition separately. ${decisionAttributes.alert_count} alerts were closed. The decision records no reason of its own.`,
    '',
    'The exact pattern the decision covers. All conditions must hold. Windows executable paths are compared case-insensitively, so the decision stores them lowercased; the signer is compared exactly:',
    `- rule: kibana.alert.rule.uuid = ${decisionAttributes.rule_id}, kibana.alert.rule.revision = ${decisionAttributes.rule_revision}`,
    ...decisionAttributes.condition.map((condition) => `- ${condition.replace('=', ' = ')}`),
    'The decision covers no other rule, rule revision, executable, signer or parent process.',
    '',
    `What the ${alerts.length} approved alerts showed, on ${hosts} host${hosts === 1 ? '' : 's'}:`,
    ...fieldLines,
    '',
    `Investigation ${decisionAttributes.investigation_id} (Alert Triage, one model call over the alerts; ${investigation.rounds} conversation rounds; status ${investigation.status}${investigation.closeReason ? `, closed as ${investigation.closeReason}` : ''}):`,
    ...verdictLines,
    ...gates.map(
      (gate) =>
        `${gate}, as Alert Triage's classification prompt defines it: ${GATE_DEFINITIONS[gate]}`
    ),
    '',
    `The alerts are in index ${ALERTS_INDEX}. Fields: kibana.alert.rule.uuid, process.executable, process.code_signature.subject_name, process.code_signature.trusted, process.parent.executable, process.command_line, kibana.alert.severity, kibana.alert.workflow_status.`,
  ].join('\n');

  const attributes = {
    source: MEMORY_SOURCE,
    decision_id: decision.id,
    investigation_id: decisionAttributes.investigation_id,
    proposal_id: decisionAttributes.proposal_id,
    rule_id: decisionAttributes.rule_id,
    rule_revision: String(decisionAttributes.rule_revision),
    decided_at: decisionAttributes.decided_at,
    expires_at: decision.expires_at,
    approved_via: decisionAttributes.approved_via,
  };
  return { content, attributes };
};

/** The id of this decision's memory in this AI index, unless it was forgotten. */
const findDecisionMemory = async () => {
  const response = await es(`/${SESSION_MEMORY_DATA_STREAM}/_search`, {
    method: 'POST',
    // The session memory store is a system data stream: reads must say they come from Kibana.
    headers: { 'X-elastic-product-origin': 'kibana' },
    body: {
      size: 100,
      sort: [{ '@timestamp': 'desc' }],
      collapse: { field: 'id' },
      query: {
        bool: {
          filter: [{ term: { space: SPACE } }, { term: { ai_index_id: AI_INDEX } }],
        },
      },
    },
  }).catch((error) => {
    if (String(error).includes('index_not_found_exception')) return { hits: { hits: [] } };
    throw error;
  });
  const latest = response.hits.hits
    .map(({ _source }) => _source)
    .find(
      (source) =>
        source.attributes?.source === MEMORY_SOURCE &&
        source.attributes?.decision_id === DECISION_ID
    );
  return latest && latest.deleted_at === undefined ? latest.id : undefined;
};

const run = async () => {
  if (!DECISION_ID) throw new Error('--decision is required');
  const decision = await readDecision();
  const { investigation_id: investigationId, key_hash: keyHash } = decision.attributes;
  const [investigation, alerts] = await Promise.all([
    readInvestigation(investigationId),
    readDecisionAlerts({ investigationId, keyHash }),
  ]);
  if (alerts.length === 0) {
    throw new Error(
      `No alerts carry the tags of ${DECISION_ID} and Investigation ${investigationId}`
    );
  }
  const verdicts = await readVerdictNotes(alerts.map(({ id }) => id));
  const memory = buildMemory({ decision, investigation, alerts, verdicts });
  const existingId = NEW_MEMORY ? undefined : await findDecisionMemory();

  console.log(memory.content);
  console.log('\nattributes:', JSON.stringify(memory.attributes));
  console.log(
    `\n${alerts.length} alerts, ${verdicts.length} verdict notes, ${investigation.messages.length} Investigation messages.`
  );
  if (DRY_RUN) {
    console.log(
      `Dry run: ${existingId ? `would revise memory ${existingId}` : 'would write a new memory'}.`
    );
    return;
  }

  const { id } = await kibana('/api/context_engine/memory/_remember', {
    method: 'POST',
    body: {
      ...(existingId ? { id: existingId } : {}),
      session_id: investigationId,
      ai_index_ids: [AI_INDEX],
      content: memory.content,
      attributes: memory.attributes,
    },
  });
  console.log(`${existingId ? 'Revised' : 'Wrote'} memory ${id} for AI index ${AI_INDEX}.`);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
