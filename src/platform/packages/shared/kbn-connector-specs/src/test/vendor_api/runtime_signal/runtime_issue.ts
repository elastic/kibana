/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * What the runtime check adds to a connector's issue. The issues are public, so they show rate
 * bands only: never a deployment, a count, or how many deployments a failure was seen in.
 */

import { DRIFT_ISSUE_LABEL, markerOf } from '../drift/issue_marker';
import { LAST_CHECKED_ROW } from '../drift/drift_issue/issue_action_sections';
import { code, plural, SKILLS } from '../drift/drift_issue/issue_markdown';
import type { ConnectorRuntime, RuntimeFinding, RuntimeReport } from './runtime_report';

/** Hidden in an issue body that reports runtime failures. */
export const RUNTIME_MARKER = `<!-- ${DRIFT_ISSUE_LABEL}-runtime -->`;

// Hidden in an issue that exists only for runtime failures, where drift has nothing to say.
const RUNTIME_ONLY_MARKER = `<!-- ${DRIFT_ISSUE_LABEL}-runtime-only -->`;

const CC_LINE = 'cc @';

/** Whether an issue body reports runtime failures. */
export const reportsRuntime = (body: string): boolean => body.includes(RUNTIME_MARKER);

/** Whether an issue was filed for runtime failures alone. */
export const isRuntimeOnly = (body: string): boolean => body.includes(RUNTIME_ONLY_MARKER);

const BANDS: ReadonlyArray<readonly [upTo: number, label: string]> = [
  [0.01, 'under 1%'],
  [0.05, '1-5%'],
  [0.1, '5-10%'],
  [0.25, '10-25%'],
  [0.5, '25-50%'],
];

/** A share of executions as a band, coarse enough that it says little about the exact count. */
export const bandOf = (rate: number): string =>
  BANDS.find(([upTo]) => rate < upTo)?.[1] ?? 'over 50%';

const FAILURE_LABEL: Record<RuntimeFinding['kind'], string> = {
  handler: 'Error in connector code',
  vendor_4xx: 'Vendor rejects the request (4xx)',
};

const shareOf = ({ rate, baselineRate }: RuntimeFinding): string =>
  baselineRate === undefined ? bandOf(rate) : `${bandOf(rate)} (before: ${bandOf(baselineRate)})`;

/** The "Runtime failures" section, which follows what the drift check found. */
export const runtimeSection = (
  { findings }: ConnectorRuntime,
  { recentDays }: { recentDays: number }
): string[] => [
  '### Runtime failures',
  RUNTIME_MARKER,
  '',
  `Actions that fail in production, over the last ${plural(recentDays, 'day')}, across deployments:`,
  '',
  '| Action | Failure | Share of executions |',
  '| --- | --- | --- |',
  ...findings.map(
    (finding) =>
      `| ${code(finding.subAction)} | ${FAILURE_LABEL[finding.kind]} | ${shareOf(finding)} |`
  ),
  '',
  'Errors in connector code are bugs in the connector. A rise in vendor rejections points to a change in what the vendor accepts, such as a new required field or a removed endpoint, that the spec may not show.',
];

/** The body with the runtime section before the line that mentions the owners, if there is one. */
export const withRuntimeSection = (body: string, section: readonly string[]): string => {
  const lines = body.split('\n');
  const ccIndex = lines.findLastIndex((line) => line.startsWith(CC_LINE));
  if (ccIndex < 1) {
    return [...lines, '', ...section].join('\n');
  }
  // The blank line before the cc line stays with it.
  return [...lines.slice(0, ccIndex - 1), '', ...section, ...lines.slice(ccIndex - 1)].join('\n');
};

export interface RenderRuntimeIssueOptions {
  readonly owners: readonly string[];
  readonly buildUrl?: string;
}

/** The issue of a connector with runtime failures and nothing for the drift check to report. */
export const renderRuntimeIssue = (
  runtime: ConnectorRuntime,
  report: RuntimeReport,
  { owners, buildUrl }: RenderRuntimeIssueOptions
): { title: string; body: string } => {
  const { connector, findings } = runtime;
  const actions = new Set(findings.map(({ subAction }) => subAction)).size;
  const id = connector.replace(/^\./, '');
  const title = `[Connectors][Validation] ${code(connector)}: ${plural(actions, 'action')} ${
    actions === 1 ? 'fails' : 'fail'
  } at runtime`;
  const body = [
    markerOf(connector),
    RUNTIME_ONLY_MARKER,
    `The runtime check found ${code(connector)} failing in production, while its vendor API specs show no drift.`,
    '',
    '| | |',
    '| --- | --- |',
    `${LAST_CHECKED_ROW} ${report.generatedAt.slice(0, 10)}${
      buildUrl ? ` ([build](${buildUrl}))` : ''
    } |`,
    '',
    ...runtimeSection(runtime, report.windows),
    '',
    '### What to do',
    '',
    "1. Find the failing calls in the connector's logs and in the vendor's docs and changelog.",
    '2. Fix the connector, or correct the spec in its overlay where the spec is wrong.',
    '',
    `The \`update-connector\` skill (\`${SKILLS}\`) can do this: in Claude Code, run \`/update-connector ${id} <link to this issue>\`. It opens a draft PR.`,
    '',
    'The weekly check updates this issue, and closes it once the failures stop and the drift check finds nothing either.',
    ...(owners.length > 0 ? ['', `${CC_LINE}${owners.join(' @')}`] : []),
  ].join('\n');
  return { title, body };
};
