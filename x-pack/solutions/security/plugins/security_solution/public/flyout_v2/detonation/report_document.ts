/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ACTIVITY_ROWS,
  FILE_CONTEXT_ROWS,
  HIGHLIGHTED_FIELDS,
  NETWORK_ROWS,
  REPORT,
  SURICATA_MATCHES,
  VERDICT_REASONS,
  YARA_MATCHES,
} from './report_data';

const fileContext = (label: string): string | undefined =>
  FILE_CONTEXT_ROWS.find(([name]) => name === label)?.[1];

const activityPaths = (kind: (typeof ACTIVITY_ROWS)[number]['kind']): string[] =>
  ACTIVITY_ROWS.filter((row) => row.kind === kind).map(({ action, path }) => `${action}: ${path}`);

/**
 * The detonation report as the document the Table and JSON tabs show, like the alert document of
 * the alert flyout. Fake data, built from the same report the Overview tab shows.
 */
export const DETONATION_DOCUMENT: Record<string, unknown> = {
  '@timestamp': '2026-11-11T09:41:00.000Z',
  event: { kind: 'detonation', category: ['malware'], type: ['info'] },
  detonation: {
    report_id: REPORT.reportId,
    verdict: REPORT.verdict,
    score: REPORT.score,
    submitted: REPORT.submitted,
    source: { link: REPORT.sourceLink, description: REPORT.sourceText },
    reasons: VERDICT_REASONS.map(
      ({ severity, title, points }) => `[${severity}] ${title} (+${points})`
    ),
  },
  file: {
    name: REPORT.fileName,
    hash: { sha256: REPORT.sha256, md5: fileContext('MD5') },
    size: fileContext('Size'),
    type: fileContext('File type'),
    code_signature: { subject_name: fileContext('Signer') },
    path: HIGHLIGHTED_FIELDS.find(({ field }) => field === 'file.path')?.values[0],
  },
  process: { name: HIGHLIGHTED_FIELDS.find(({ field }) => field === 'process.name')?.values[0] },
  dns: {
    question: {
      name: HIGHLIGHTED_FIELDS.find(({ field }) => field === 'dns.question.name')?.values[0],
    },
  },
  destination: {
    ip: HIGHLIGHTED_FIELDS.find(({ field }) => field === 'destination.ip')?.values[0],
  },
  rule: { id: REPORT.ruleId, name: REPORT.ruleName },
  network: NETWORK_ROWS.map(
    ({ host, detail, port, flag }) => `${host}:${port} · ${detail} · ${flag}`
  ),
  activity: {
    files: activityPaths('files'),
    processes: activityPaths('processes'),
    registry: activityPaths('registry'),
  },
  signatures: {
    suricata: SURICATA_MATCHES.map(({ sid, name, target }) => `${sid} ${name} (${target})`),
    yara: YARA_MATCHES.map(({ rule, detail }) => `${rule} · ${detail}`),
  },
};

/**
 * Fields pinned to the top of the Table tab by default: the highlighted fields of the Overview tab.
 */
export const DETONATION_DEFAULT_PINNED_FIELDS = HIGHLIGHTED_FIELDS.map(({ field }) => field);
