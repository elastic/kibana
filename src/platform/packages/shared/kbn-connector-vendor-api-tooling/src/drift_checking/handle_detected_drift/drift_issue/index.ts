/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * A connector's drift issue: its title, and a body made of the sections in this folder. What the
 * check concluded is worked out once by `conclusionsOf`; everything here is layout.
 */

import type { ConnectorDrift } from '../../drift_types';
import { markerOf } from '../issue_marker';
import { OVERLAY } from '../../../shared/common/vendor_api_files';
import type { DriftConclusions } from './drift_conclusions';
import { conclusionsOf } from './drift_conclusions';
import {
  actionsSection,
  changedFieldsSection,
  factsOf,
  LAST_CHECKED_ROW,
  whySection,
} from './issue_action_sections';
import { cell, code, link, listed, SKILLS, UPDATE_CONNECTOR_LABEL } from './issue_markdown';
import { summaryOf } from './issue_summary';
import { additionsSectionOf, correctionsSection } from './issue_vendor_sections';
import { moveCommand, newerVersionMarkers, newerVersionsOf } from './newer_version_issue';
import { specChanges } from './spec_changes';
import { plural } from '../../../emulator/schema/plural';
// GitHub rejects issue bodies longer than 65536 characters.
const MAX_BODY_LENGTH = 60000;

// The line mentioning the connector's owners, the last of the body.
const CC_LINE = 'cc @';
const ccLineOf = (owners: readonly string[]): string[] =>
  owners.length > 0 ? ['', `${CC_LINE}${owners.join(' @')}`] : [];

// The lines on how to run the `update-connector` skill, which change with the tooling, not the vendor.
const UPDATE_CONNECTOR_LINE_STARTS = [
  `The \`update-connector\` skill (`,
  `To have an agent try it on CI instead`,
];

/**
 * An issue body without when it was last checked, which changes on every run, without who
 * it mentions, which changes with CODEOWNERS rather than with the vendor, and without the lines
 * on how to run the `update-connector` skill, to compare findings.
 */
export const findingsOf = (body: string): string =>
  body
    .split('\n')
    .filter(
      (line) =>
        !line.startsWith(LAST_CHECKED_ROW) &&
        !line.startsWith(CC_LINE) &&
        !UPDATE_CONNECTOR_LINE_STARTS.some((start) => line.startsWith(start))
    )
    .join('\n')
    .trim();

// What needs attention besides the actions: problems outside them, spec changes no action calls,
// spec corrections that no longer apply, and specs that couldn't be fetched or classified.
// Counted as the "Other problems" table lists them, one row per operation.
const problemsOutsideActions = (drift: ConnectorDrift, found: DriftConclusions): number =>
  (drift.verdict === 'kibana-regression' ? found.snapshotProblems : found.latestProblems).length +
  found.attention.unattached +
  found.stale.length +
  Object.values(drift.sources).filter(
    ({ status, changes, newerVersion }) =>
      status === 'unreachable' || newerVersion !== undefined || (status === 'changed' && !changes)
  ).length;

/**
 * Every drift issue's title: `[Connectors][Validation] `.acme`: 2 actions need attention`, or
 * the problems that do when no action does.
 */
const titleOf = (drift: ConnectorDrift, found: DriftConclusions, subject = ''): string => {
  const { attention } = found;
  // When a latest spec didn't load, no action could be checked against it.
  const actions = drift.verdict === 'unknown' ? attention.total : attention.actions.size;
  const problems = actions === 0 ? problemsOutsideActions(drift, found) : 0;
  const [count, noun] = problems > 0 ? [problems, 'problem'] : [actions, 'action'];
  return `[Connectors][Validation] \`${drift.connector}\`: ${subject}${plural(count, noun)} ${
    count === 1 ? 'needs' : 'need'
  } attention`;
};

interface Section {
  readonly lines: readonly string[];
  /**
   * How readily the section goes when the body doesn't fit: the lowest number is dropped first.
   * A section without one always stays.
   */
  readonly dropFirst?: number;
}

/**
 * The sections as one body, within GitHub's limit. Whole sections are dropped, the least useful
 * first, rather than the text being cut: a cut lands in the middle of a table row or a fold, and
 * takes "What to do" with it, which is the part that says how to fix the issue.
 */
const assembleBody = (sections: readonly Section[]): string => {
  const join = (dropped: ReadonlySet<Section>) =>
    sections
      .filter((section) => !dropped.has(section))
      .flatMap(({ lines }) => lines)
      .join('\n');

  const droppable = sections
    .filter(({ dropFirst, lines }) => dropFirst !== undefined && lines.length > 0)
    .sort((a, b) => (a.dropFirst ?? 0) - (b.dropFirst ?? 0));

  const dropped = new Set<Section>();
  let body = join(dropped);
  for (const section of droppable) {
    if (body.length <= MAX_BODY_LENGTH) {
      break;
    }
    dropped.add(section);
    body = join(dropped);
  }
  if (body.length > MAX_BODY_LENGTH) {
    // Even what has to stay is too long.
    return `${body.slice(
      0,
      MAX_BODY_LENGTH
    )}\n\n…truncated; run the command above for the full report.`;
  }
  return dropped.size > 0
    ? `${body}\n\n${plural(
        dropped.size,
        'section'
      )} left out to fit GitHub's limit; run the command above for all of it.`
    : body;
};

export interface RenderDriftIssueOptions {
  /** The teams owning the connector's folder, without the `@`. */
  readonly owners: readonly string[];
  /** The build that ran the check. */
  readonly buildUrl?: string;
}

/** How to have the `update-connector` skill do the steps: in Claude Code, or on CI through a label. */
const updateConnectorLines = (id: string): string[] => [
  `The \`update-connector\` skill (\`${SKILLS}\`) does all of this: in Claude Code, run \`/update-connector ${id} <link to this issue>\`. It opens a draft PR.`,
  '',
  `To have an agent try it on CI instead, add the \`${UPDATE_CONNECTOR_LABEL}\` label to this issue. A workflow runs the skill, opens a draft PR that closes this issue and comments here with the result, or why it didn't open one. It needs write access to apply, requests you as a reviewer, and removes the label when it's done, so apply it again to retry. Review the PR like any other change: the agent can be wrong.`,
];

/** The numbered steps that close every issue, and who to tell about it. */
const whatToDoSection = (
  drift: ConnectorDrift,
  found: DriftConclusions,
  owners: readonly string[]
): string[] => {
  const id = drift.connector.replace(/^\./, '');
  const { stale, movesCausedBy, serverPaths } = found;
  const movedCorrections = stale.filter(({ latest }) => latest?.status === 'moved');
  let firstStep: string;
  if (movesCausedBy !== undefined) {
    firstStep = `In \`${OVERLAY}\`, keep the ${listed(
      serverPaths.map(code)
    )} base path when correction ${movesCausedBy + 1} changes the servers${
      movedCorrections.length > 0
        ? `, and point ${movedCorrections.length === 1 ? 'correction' : 'corrections'} ${listed(
            movedCorrections.map(({ index }) => String(index + 1))
          )} at the moved paths`
        : ''
    }.`;
  } else if (drift.verdict === 'unknown') {
    firstStep = `Find where the vendor publishes the spec now, and update the source's \`url\` in \`manifest.json\`.`;
  } else if (drift.verdict === 'kibana-regression') {
    firstStep = `Find what changed on the connector's side: the problems above occur against the committed snapshot, without any vendor change.`;
  } else {
    firstStep = `Check the vendor's docs and changelog for the changes above, then update the connector, or correct the spec in \`${OVERLAY}\` where the spec is wrong.`;
  }
  const newer = newerVersionsOf(drift);
  // Moving to a newer version is a connector update of its own, which `--refresh` doesn't do.
  const newerVersionNote =
    newer.length > 0
      ? [
          `The vendor has also published a newer version of ${listed(
            newer.map(({ source }) => code(source))
          )}. Moving to it is a separate update:`,
          '```sh',
          ...newer.map(({ source, newerUrl }) => moveCommand(drift.connector, source, newerUrl)),
          '```',
          '',
        ]
      : [];
  return [
    '### What to do',
    '',
    `1. ${firstStep}`,
    '2. Check the result, which also prints the full check output:',
    '   ```sh',
    `   node scripts/connector_vendor_api --drift --connector ${id}`,
    '   ```',
    '3. Refresh the artifacts:',
    '   ```sh',
    `   node scripts/connector_vendor_api --connector ${id} --refresh`,
    '   ```',
    '',
    ...newerVersionNote,
    ...updateConnectorLines(id),
    '',
    'The weekly check updates this issue, and closes it once it finds nothing here that needs attention.',
    ...ccLineOf(owners),
  ];
};

/**
 * The title and body of a connector's drift issue: what needs attention first, then each action
 * with its status, then the details. The same drift always renders the same.
 */
export const renderDriftIssue = (
  drift: ConnectorDrift,
  { owners, buildUrl }: RenderDriftIssueOptions
): { title: string; body: string } => {
  const found = conclusionsOf(drift);
  const { alert, summary } = summaryOf(drift, found);
  const sections: Section[] = [
    {
      lines: [
        markerOf(drift.connector),
        ...newerVersionMarkers(drift),
        `> [!${alert}]`,
        // A blank quoted line separates the summary's paragraphs inside the alert.
        ...summary.split('\n').map((line) => (line ? `> ${line}` : '>')),
        '',
        '| | |',
        '|---|---|',
        ...factsOf(drift, found, buildUrl),
        '',
      ],
    },
    ...findingSections(drift, found),
    { lines: whatToDoSection(drift, found, owners) },
  ];
  return { title: titleOf(drift, found), body: assembleBody(sections) };
};

/**
 * A newer-version issue's steps: move, then set the version the connector sends and review that,
 * or fix what fails; then check.
 */
const newerWhatToDo = (
  drift: ConnectorDrift,
  owners: readonly string[],
  passes: boolean
): string[] => {
  const id = drift.connector.replace(/^\./, '');
  const newer = newerVersionsOf(drift);
  const sent = drift.newer?.sentByConnector === true;
  // Every source the connector sends, and only those: each is a change someone has to make. The
  // version it sends can differ from the spec's (Azure Blob's), so only the new one is named.
  const sentSources = newer.filter(({ sentByConnector }) => sentByConnector);
  const sentStep = `Set the API version the connector sends to the new one, such as Azure's \`api-version\` or \`x-ms-version\` or GitHub's \`X-GitHub-Api-Version\`: ${listed(
    sentSources.map(({ source, latest }) => `${code(source)} to ${code(latest)}`),
    sentSources.length
  )}.`;
  const steps = passes
    ? [
        sentStep,
        "Check the vendor's changelog between the versions for what the spec doesn't show, such as defaults, paging, error codes or what a field means, and that the new version is available wherever the connector runs: every region, sovereign clouds, and the on-premises or emulated endpoints its configuration allows.",
      ]
    : [
        ...(sent ? [sentStep] : []),
        `Fix what fails above: update the connector, or correct the spec in \`${OVERLAY}\` where the spec is wrong.`,
      ];
  return [
    '### What to do',
    '',
    `1. Move ${
      newer.length === 1 ? 'the source' : 'the sources'
    } to the newer version. This records the actions against it and refreshes the snapshot:`,
    '   ```sh',
    ...newer.map(({ source, newerUrl }) => `   ${moveCommand(drift.connector, source, newerUrl)}`),
    '   ```',
    ...steps.map((step, index) => `${index + 2}. ${step}`),
    `${steps.length + 2}. Check the result, which also prints the full check output:`,
    '   ```sh',
    `   node scripts/connector_vendor_api --drift --connector ${id}`,
    '   ```',
    '',
    ...updateConnectorLines(id),
    '',
    sent
      ? "The weekly check updates this issue, and closes it once the sources have moved. Until then it keeps refreshing the current version's snapshot."
      : "The weekly check updates this issue, and closes it once the connector passes against the newer version, which it then moves to. Until then it keeps refreshing the current version's snapshot.",
    ...ccLineOf(owners),
  ];
};

/**
 * The issue of a connector that passes against the latest specs, about a newer version its
 * vendor names: what fails against it, or, when the connector passes but sends the version
 * itself, that moving to it is a change for its owners. Then how to move.
 */
export const renderNewerVersionIssue = (
  drift: ConnectorDrift,
  { owners, buildUrl }: RenderDriftIssueOptions
): { title: string; body: string } => {
  const newer = newerVersionsOf(drift);
  const named = listed(
    newer.map(({ source }) => code(source)),
    newer.length
  );
  const against = drift.newer?.drift;
  const found = against && conclusionsOf(against);
  const passes = drift.newer?.validates === true;
  const [it, its, them] =
    newer.length === 1 ? ['it', 'its URL names', 'it'] : ['them', 'their URLs name', 'them'];
  const stillCalls = `The connector still calls the version ${its}, whose snapshot the weekly check keeps up to date.`;
  const lead = passes
    ? `**Every action of \`${drift.connector}\` passes against the newer version of ${named} its vendor published, but the connector sends the version itself,** so moving to ${them} changes what it calls and needs its owners. ${stillCalls}`
    : `**The vendor has published a newer version of ${named}, and \`${drift.connector}\` doesn't pass against ${it} yet.** ${stillCalls}`;
  const detail = passes
    ? []
    : (against && found
        ? // The drift's summary speaks of the latest spec, which here is the newer version.
          summaryOf(against, found).summary.replaceAll('the latest spec', 'the newer version')
        : `The newer version couldn't be checked: ${drift.newer?.error ?? 'unknown error'}`
      )
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'));
  const sections: Section[] = [
    {
      lines: [
        markerOf(drift.connector),
        ...newerVersionMarkers(drift),
        passes ? '> [!NOTE]' : '> [!WARNING]',
        `> ${lead}`,
        ...(detail.length > 0 ? ['>', ...detail] : []),
        '',
        '| | |',
        '|---|---|',
        `| **Connector** | ${link(code(drift.connector), drift.folder)} |`,
        ...newer.map(
          ({ source, url, newerUrl, current, latest }) =>
            `| **Vendor spec ${code(source)}** | ${url ? `[${code(current)}](${url})` : code(current)} → ${
              newerUrl ? `[${code(latest)}](${newerUrl})` : code(latest)
            } |`
        ),
        ...(drift.checkedAt
          ? [
              `${LAST_CHECKED_ROW} ${drift.checkedAt.slice(0, 10)}${
                buildUrl ? ` ([build](${buildUrl}))` : ''
              } |`,
            ]
          : []),
        '',
      ],
    },
    ...(against && found ? findingSections(against, found) : []),
    { lines: newerWhatToDo(drift, owners, passes) },
  ];
  const title = passes
    ? `[Connectors][Validation] \`${drift.connector}\`: ${plural(
        newer.length,
        'newer vendor version'
      )} to move to`
    : against && found
      ? titleOf(against, found, 'newer vendor version, ')
      : `[Connectors][Validation] \`${drift.connector}\`: newer vendor version didn't load`;
  return { title, body: assembleBody(sections) };
};

/** What a drift found, below its alert: the actions, why, and the details. */
const findingSections = (drift: ConnectorDrift, found: DriftConclusions): Section[] => {
  // The problems outside the actions, with the changes to review that no action calls.
  const problemRows = [...found.tabledProblems, ...found.unattachedProblems];
  const changes = specChanges(drift);
  return [
    { lines: actionsSection(drift, found) },
    { lines: whySection(drift, found) },
    { lines: changedFieldsSection(found), dropFirst: 3 },
    { lines: additionsSectionOf(drift), dropFirst: 2 },
    { lines: correctionsSection(drift, found), dropFirst: 4 },
    {
      lines:
        problemRows.length > 0
          ? [
              '### Other problems',
              '',
              '| Problem | Operation | Details | How to fix |',
              '|---|---|---|---|',
              ...problemRows.map(
                ({ problem, operation, details, fix }) =>
                  `| ${problem} | ${operation} | ${cell(details)} | ${fix} |`
              ),
              '',
            ]
          : [],
      dropFirst: 5,
    },
    { lines: changes.length > 0 ? ['### Spec changes', '', ...changes] : [], dropFirst: 1 },
  ];
};
