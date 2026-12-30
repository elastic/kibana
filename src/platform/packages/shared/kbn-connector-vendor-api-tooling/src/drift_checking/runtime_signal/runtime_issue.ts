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

import { DRIFT_ISSUE_LABEL, markerOf } from '../handle_detected_drift/issue_marker';
import { LAST_CHECKED_ROW } from '../handle_detected_drift/drift_issue/issue_action_sections';
import { code, plural, SKILLS } from '../handle_detected_drift/drift_issue/issue_markdown';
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

const RUNTIME_HEADING = '### Runtime failures';

// Where the runtime section of a body is: from its heading to the next heading or the owners line.
const runtimeSectionRange = (
  lines: readonly string[]
): { start: number; end: number } | undefined => {
  const start = lines.indexOf(RUNTIME_HEADING);
  if (start === -1) {
    return undefined;
  }
  const next = lines.findIndex(
    (line, index) => index > start && (line.startsWith('### ') || line.startsWith(CC_LINE))
  );
  let end = next === -1 ? lines.length : next;
  while (end > start && lines[end - 1] === '') {
    end--;
  }
  return { start, end };
};

/** The runtime section an issue body already has, to keep it while the runtime check is silent. */
export const existingRuntimeSection = (body: string): string[] | undefined => {
  const lines = body.split('\n');
  const range = runtimeSectionRange(lines);
  return range ? lines.slice(range.start, range.end) : undefined;
};

interface RuntimeRow {
  readonly subAction: string;
  readonly line: string;
}

// The rows of an issue's runtime table.
const listedRows = (body: string): RuntimeRow[] =>
  (existingRuntimeSection(body) ?? []).flatMap((line) => {
    const [, subAction] = /^\| `([^`]+)` \|/.exec(line) ?? [];
    return subAction ? [{ subAction, line }] : [];
  });

/** The actions an issue's runtime table lists. */
export const listedSubActions = (body: string): string[] =>
  listedRows(body).map(({ subAction }) => subAction);

// This run's findings, and the rows of the open issue for actions this run neither found failing
// nor judged clean: dropping those would let the issue close while they still fail.
const runtimeRows = (
  { findings, cleanSubActions }: ConnectorRuntime,
  openIssueBody: string = ''
): RuntimeRow[] => {
  const found = findings.map((finding) => ({
    subAction: finding.subAction,
    line: `| ${code(finding.subAction)} | ${FAILURE_LABEL[finding.kind]} | ${shareOf(finding)} |`,
  }));
  const settled = new Set([...cleanSubActions, ...found.map(({ subAction }) => subAction)]);
  const kept = listedRows(openIssueBody).filter(({ subAction }) => !settled.has(subAction));
  // Ordered by action, so a row that goes from found to kept doesn't move.
  return [...found, ...kept].sort((a, b) =>
    a.subAction < b.subAction ? -1 : a.subAction > b.subAction ? 1 : 0
  );
};

/**
 * The "Runtime failures" section, which follows what the drift check found. Given the body of the
 * connector's open issue, it keeps the actions listed there until they are judged clean. Empty when
 * there is no action to list.
 */
export const runtimeSection = (
  runtime: ConnectorRuntime,
  { recentDays }: { recentDays: number },
  openIssueBody?: string
): string[] => {
  const rows = runtimeRows(runtime, openIssueBody);
  if (rows.length === 0) {
    return [];
  }
  return [
    RUNTIME_HEADING,
    RUNTIME_MARKER,
    '',
    `Actions that fail in production, over the last ${plural(recentDays, 'day')}, across deployments. An action stays listed, as last reported, until a check finds it clean:`,
    '',
    '| Action | Failure | Share of executions |',
    '| --- | --- | --- |',
    ...rows.map(({ line }) => line),
    '',
    'Errors in connector code are bugs in the connector. A rise in vendor rejections points to a change in what the vendor accepts, such as a new required field or a removed endpoint, that the spec may not show.',
  ];
};

/**
 * Whether the runtime check judged every action the issue lists clean. An action that fell below
 * the executions needed to judge it, or whose failure was only held back, isn't evidence of
 * recovery.
 */
export const listedSubActionsAreClean = (body: string, { cleanSubActions }: ConnectorRuntime) =>
  listedSubActions(body).every((subAction) => cleanSubActions.includes(subAction));

/** The body with its runtime section, if it has one, taken out. */
const withoutRuntimeSection = (body: string): string => {
  const lines = body.split('\n');
  const range = runtimeSectionRange(lines);
  if (!range) {
    return body;
  }
  // The blank line before the section goes with it.
  const from = range.start > 0 && lines[range.start - 1] === '' ? range.start - 1 : range.start;
  return [...lines.slice(0, from), ...lines.slice(range.end)].join('\n');
};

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

/** The body with its runtime section replaced by `section`, or added if it had none. */
export const replaceRuntimeSection = (body: string, section: readonly string[]): string =>
  withRuntimeSection(withoutRuntimeSection(body), section);

export interface RenderRuntimeIssueOptions {
  readonly owners: readonly string[];
  readonly buildUrl?: string;
  /** The body of the connector's open issue, whose actions stay listed until judged clean. */
  readonly openIssueBody?: string;
}

/** The issue of a connector with runtime failures and nothing for the drift check to report. */
export const renderRuntimeIssue = (
  runtime: ConnectorRuntime,
  report: RuntimeReport,
  { owners, buildUrl, openIssueBody }: RenderRuntimeIssueOptions
): { title: string; body: string } => {
  const { connector } = runtime;
  const actions = new Set(runtimeRows(runtime, openIssueBody).map(({ subAction }) => subAction))
    .size;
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
    ...runtimeSection(runtime, report.windows, openIssueBody),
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
