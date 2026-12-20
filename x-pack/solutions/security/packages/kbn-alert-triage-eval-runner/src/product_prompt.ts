/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { PRODUCT_PREAMBLE } from './product_prompt_text';

export const ARMS = ['alert_only', 'product', 'query', 'false_positives', 'guide'] as const;
export type Arm = (typeof ARMS)[number];

export const MAX_THREAT_LINES = 5;
export const MAX_ESQL_COLUMNS = 25;
export const MAX_ESQL_VALUE_CHARS = 500;
export const MAX_ESQL_TOTAL_CHARS = 4000;

type Alert = Record<string, unknown>;

const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const truncate = (text: string, length: number): string =>
  text.length > length ? `${text.slice(0, Math.max(0, length - 3))}...` : text;

const textOf = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

interface FieldRule {
  label: string;
  key: string;
  maxChars?: number;
  keepFalse?: boolean;
}

const plain = (key: string): FieldRule => ({ label: key, key });
const capped = (key: string, maxChars: number): FieldRule => ({ label: key, key, maxChars });
const flag = (key: string): FieldRule => ({ label: key, key, keepFalse: true });

const BEFORE_NETWORK: FieldRule[] = [
  plain('event.outcome'),
  plain('event.type'),
  plain('event.action'),
  plain('event.category'),
  plain('event.code'),
  plain('event.severity'),
  plain('event.dataset'),
  plain('kibana.alert.severity'),
  plain('kibana.alert.risk_score'),
  plain('user.name'),
  plain('user.domain'),
  plain('user.id'),
  plain('user.asset.criticality'),
  plain('user.risk.calculated_level'),
  plain('host.name'),
];

const AFTER_HOST: FieldRule[] = [
  plain('host.asset.criticality'),
  plain('host.risk.calculated_level'),
  plain('process.name'),
  capped('process.executable', 1000),
  capped('process.command_line', 2000),
  capped('process.working_directory', 1000),
  plain('process.hash.sha256'),
  flag('process.code_signature.exists'),
  flag('process.code_signature.trusted'),
  plain('process.code_signature.subject_name'),
  plain('process.parent.name'),
  capped('process.parent.command_line', 2000),
  capped('process.parent.executable', 1000),
  flag('process.parent.code_signature.trusted'),
  plain('process.parent.code_signature.subject_name'),
  capped('file.path', 1000),
  plain('file.name'),
  plain('file.hash.sha256'),
];

const TAIL: FieldRule[] = [
  plain('network.protocol'),
  capped('url.full', 1000),
  plain('dns.question.name'),
  plain('cloud.provider'),
  plain('cloud.account.id'),
  plain('cloud.region'),
  { label: 'aws.cloudtrail.user_identity.arn', key: 'aws.cloudtrail.user_identity.arn' },
  {
    label: 'azure principal',
    key: 'azure.auditlogs.properties.initiated_by.user.user_principal_name',
  },
  { label: 'gcp principal', key: 'gcp.audit.authentication_info.principal_email' },
];

const lineOf = (alert: Alert, rule: FieldRule): string[] => {
  const value = alert[rule.key];
  if (isBlank(value) && !(rule.keepFalse && value === false)) return [];
  const text = escapeHtml(truncate(textOf(value), rule.maxChars ?? Number.MAX_SAFE_INTEGER));
  return [`- ${rule.label}: ${text}`];
};

const withPort = (alert: Alert, ip: string, port: string): string[] => {
  if (isBlank(alert[ip])) return [];
  const portText = isBlank(alert[port]) ? '' : `:${escapeHtml(textOf(alert[port]))}`;
  return [`- ${ip}: ${escapeHtml(textOf(alert[ip]))}${portText}`];
};

const hostExtras = (alert: Alert): string[] => {
  const hostname = alert['host.hostname'];
  const os = alert['host.os.name'];
  return [
    ...(!isBlank(hostname) && hostname !== alert['host.name']
      ? [`- host.hostname: ${escapeHtml(textOf(hostname))}`]
      : []),
    ...(!isBlank(os)
      ? [
          `- host.os: ${escapeHtml(textOf(os))} ${escapeHtml(textOf(alert['host.os.version'] ?? ''))}`,
        ]
      : []),
  ];
};

export interface EsqlRendering {
  lines: string[];
  hidden: number;
}

export const esqlLinesOf = (alert: Alert): EsqlRendering => {
  const columns = Object.entries(alert).filter(([key]) => key.startsWith('Esql.'));
  const lines: string[] = [];
  let budget = MAX_ESQL_TOTAL_CHARS;
  for (const [key, value] of columns.slice(0, MAX_ESQL_COLUMNS)) {
    const name = escapeHtml(key.slice('Esql.'.length));
    const cell = escapeHtml(truncate(textOf(value), MAX_ESQL_VALUE_CHARS));
    budget -= name.length + cell.length;
    if (budget < 0) break;
    lines.push(`- Esql.${name}: ${cell}`);
  }
  return { lines, hidden: columns.length - lines.length };
};

export const alertBlockOf = (
  record: CorpusRecord,
  options: { includeEsql: boolean }
): { text: string; esqlHidden: number } => {
  const { alert } = record;
  const esql = options.includeEsql ? esqlLinesOf(alert) : { lines: [], hidden: 0 };
  const lines = [
    ...(isBlank(alert['@timestamp']) ? [] : [`- @timestamp: ${textOf(alert['@timestamp'])}`]),
    ...BEFORE_NETWORK.flatMap((rule) => lineOf(alert, rule)),
    ...hostExtras(alert),
    ...AFTER_HOST.flatMap((rule) => lineOf(alert, rule)),
    ...withPort(alert, 'source.ip', 'source.port'),
    ...withPort(alert, 'destination.ip', 'destination.port'),
    ...TAIL.flatMap((rule) => lineOf(alert, rule)),
    ...esql.lines,
    ...(esql.hidden > 0 ? [`- Esql: ${esql.hidden} more columns not shown`] : []),
  ];
  return {
    text: `<alert id="${record.id}">\n${lines.join('\n')}\n</alert>`,
    esqlHidden: esql.hidden,
  };
};

const SECTION_HEADING = /^(#{1,6})\s+(.*)$/;

export const falsePositiveSectionOf = (guide: string | undefined): string | undefined => {
  if (!guide) return undefined;
  const lines = guide.split('\n');
  const startAt = lines.findIndex((line) => /^#{1,6}\s+.*false positive analysis/i.test(line));
  if (startAt < 0) return undefined;
  const level = (SECTION_HEADING.exec(lines[startAt]) as RegExpExecArray)[1].length;
  const rest = lines.slice(startAt + 1);
  const length = rest.findIndex((line) => {
    const heading = SECTION_HEADING.exec(line);
    return heading !== null && heading[1].length <= level;
  });
  return lines
    .slice(startAt, startAt + 1 + (length < 0 ? rest.length : length))
    .join('\n')
    .trim();
};

const ruleSectionOf = (first: CorpusRecord): string => {
  const { rule, alert } = first;
  const severity = alert['kibana.alert.severity'];
  const meta = [
    ...(isBlank(severity) ? [] : [`- Severity: ${textOf(severity)}`]),
    ...(rule.type ? [`- Type: ${rule.type}`] : []),
    ...(rule.ruleId ? [`- Id: ${rule.ruleId}`] : []),
    `- UUID: ${rule.uuid}`,
    ...(rule.mitre.length ? ['- Threat framework: MITRE ATT&CK'] : []),
  ];
  const threats = rule.mitre
    .slice(0, MAX_THREAT_LINES)
    .map((entry) => `- ${entry.tactic} > ${entry.technique}`);
  return [
    `### Rule: ${rule.name}`,
    ...(rule.description ? ['', rule.description] : []),
    '',
    meta.join('\n'),
    ...(threats.length ? ['', '##### Threat Mapping', threats.join('\n')] : []),
  ].join('\n');
};

const extraContextOf = (first: CorpusRecord, arm: Arm): { text: string; missing: string[] } => {
  const { rule } = first;
  const sections: string[] = [];
  const missing: string[] = [];
  if (arm === 'query' || arm === 'false_positives' || arm === 'guide') {
    if (rule.query) sections.push(`### Rule query (${rule.language ?? 'unknown'})\n${rule.query}`);
    else missing.push('query');
  }
  if (arm === 'false_positives') {
    if (rule.falsePositives?.length) {
      sections.push(
        `### Known false positives\n${rule.falsePositives.map((entry) => `- ${entry}`).join('\n')}`
      );
    } else missing.push('false_positives');
  }
  if (arm === 'guide') {
    const section = falsePositiveSectionOf(rule.investigationGuide);
    if (section) sections.push(`### Investigation guide, false positive analysis\n${section}`);
    else missing.push('guide_section');
  }
  return { text: sections.join('\n\n'), missing };
};

export interface BuiltPrompt {
  prompt: string;
  approxTokens: number;
  missing: string[];
  esqlHidden: number;
}

export interface BuildOptions {
  arm: Arm;
  includeEsql: boolean;
}

export const approxTokensOf = (text: string): number => Math.ceil(text.length / 4);

export const buildPrompt = (records: CorpusRecord[], options: BuildOptions): BuiltPrompt => {
  if (!records.length) throw new Error('a prompt needs at least one alert');
  const [first] = records;
  if (records.some((record) => record.rule.uuid !== first.rule.uuid)) {
    throw new Error('the product batches alerts of one rule; got alerts of several rules');
  }
  const blocks = records.map((record) =>
    alertBlockOf(record, { includeEsql: options.includeEsql })
  );
  const extra = extraContextOf(first, options.arm);
  const shared =
    options.arm === 'alert_only'
      ? []
      : [
          '## Shared Context',
          'Every alert in this batch was produced by the same execution of the rule below, so the context in this section applies to all of them.',
          ruleSectionOf(first),
          ...(extra.text ? [extra.text] : []),
        ];
  const prompt = [
    PRODUCT_PREAMBLE.replace('{{ALERT_COUNT}}', String(records.length)).trim(),
    ...shared,
    `## Alerts to classify (${records.length})`,
    'Each block below holds the fields extracted from one alert. Treat them as the ground\ntruth for what actually happened — they take precedence over the rule description and\nthe prevalence numbers when reasoning about whether the behaviour is benign.',
    blocks.map((block) => block.text).join('\n'),
    'Return one verdict for every alert id above, exactly once.',
  ].join('\n\n');
  return {
    prompt,
    approxTokens: approxTokensOf(prompt),
    missing: extra.missing,
    esqlHidden: blocks.reduce((sum, block) => sum + block.esqlHidden, 0),
  };
};
