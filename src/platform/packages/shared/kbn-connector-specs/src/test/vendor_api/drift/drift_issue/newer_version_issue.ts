/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorDrift } from '../detect_drift';
import { markerOf, newerVersionMarkerOf } from '../issue_marker';
import { OVERLAY } from '../../spec/load_vendor_specs';
import { LAST_CHECKED_ROW } from './issue_action_sections';
import { code, link, listed, plural, SKILLS } from './issue_markdown';

/** A source whose vendor names a higher version than its URL does. */
export interface NewerVersionSource {
  readonly source: string;
  readonly url?: string;
  readonly current: string;
  readonly latest: string;
}

/** The sources of a drift whose vendor names a newer version. */
export const newerVersionsOf = ({ sources }: ConnectorDrift): NewerVersionSource[] =>
  Object.entries(sources).flatMap(([source, { url, newerVersion }]) =>
    newerVersion ? [{ source, ...(url ? { url } : {}), ...newerVersion }] : []
  );

/** The hidden markers of the sources an issue reports a newer version of. */
export const newerVersionMarkers = (drift: ConnectorDrift): string[] =>
  newerVersionsOf(drift).map(({ source }) => newerVersionMarkerOf(source));

/** The command that moves a source to the vendor's newer version. */
export const moveCommand = (connector: string, source: string): string =>
  `node scripts/connector_vendor_api --connector ${connector.replace(
    /^\./,
    ''
  )} --source ${source}=<URL of the newer version>`;

/**
 * The issue of a connector whose only finding is a newer vendor version: the versions and how to
 * move to them. Its spec changes are in the refresh PR, so it doesn't list them, which also keeps
 * the issue the same from week to week until the versions change.
 */
export const renderNewerVersionIssue = (
  drift: ConnectorDrift,
  { owners, buildUrl }: { readonly owners: readonly string[]; readonly buildUrl?: string }
): { title: string; body: string } => {
  const newer = newerVersionsOf(drift);
  const id = drift.connector.replace(/^\./, '');
  const named = listed(newer.map(({ source }) => code(source)));
  const title = `[Connectors][Validation] \`${drift.connector}\`: ${plural(
    newer.length,
    'newer vendor version'
  )} to move to`;
  const lines = [
    markerOf(drift.connector),
    ...newerVersionMarkers(drift),
    '> [!NOTE]',
    `> **The vendor has published a newer version of ${named}.** The connector is checked against the version ${
      newer.length === 1 ? 'the URL names' : 'the URLs name'
    }, so the newer one isn't checked yet. Moving to it is a connector update; meanwhile the refresh PR keeps the current version's snapshot up to date.`,
    '',
    '| | |',
    '|---|---|',
    `| **Connector** | ${link(code(drift.connector), drift.folder)} |`,
    ...newer.map(
      ({ source, url, current, latest }) =>
        `| **Vendor spec ${code(source)}** | ${
          url ? `[${code(current)}](${url})` : code(current)
        } → ${code(latest)} |`
    ),
    ...(drift.checkedAt
      ? [
          `${LAST_CHECKED_ROW} ${drift.checkedAt.slice(0, 10)}${
            buildUrl ? ` ([build](${buildUrl}))` : ''
          } |`,
        ]
      : []),
    '',
    '### What to do',
    '',
    `1. Move ${
      newer.length === 1 ? 'the source' : 'each source'
    } to the newer version. This records the actions against it, refreshes the snapshot and shows what changed:`,
    '   ```sh',
    ...newer.map(({ source }) => `   ${moveCommand(drift.connector, source)}`),
    '   ```',
    `2. Update the connector for what changed, including any API version it sends, or correct the spec in \`${OVERLAY}\` where the spec is wrong.`,
    '3. Check the result, which also prints the full check output:',
    '   ```sh',
    `   node scripts/connector_vendor_api --drift --connector ${id}`,
    '   ```',
    '',
    `The \`update-connector\` skill (\`${SKILLS}\`) does all of this: in Claude Code, run \`/update-connector ${id} <link to this issue>\`. It opens a draft PR.`,
    '',
    'The weekly check updates this issue, and closes it once no source has a newer version.',
    ...(owners.length > 0 ? ['', `cc ${owners.map((owner) => `@${owner}`).join(' ')}`] : []),
  ];
  return { title, body: lines.join('\n') };
};
