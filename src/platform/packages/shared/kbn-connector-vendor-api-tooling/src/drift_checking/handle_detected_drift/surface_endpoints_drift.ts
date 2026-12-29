/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Issues about the hosts a connector declares in `endpoints.json`: one per connector with a
 * difference only a person can settle, found again by a marker of its own, so it never mixes
 * with the connector's vendor spec issue. Hosts the vendor added need no issue; the refresh PR
 * writes them.
 */

import { errorMessage } from '../../emulator/schema/error_message';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import type { EndpointsDrift, ReviewItem } from '../endpoints/compare_endpoints';
import { DRIFT_ISSUE_LABEL } from './issue_marker';
import type { DriftIssue, IssueTracker, SurfaceAction } from './surface_drift';

export interface EndpointsDriftEntry {
  readonly connector: string;
  readonly displayName: string;
  /** The connector's folder, relative to the repository root. */
  readonly folder: string;
  readonly endpoints: EndpointsDrift;
}

export const endpointsMarkerOf = (connector: string): string =>
  `<!-- ${DRIFT_ISSUE_LABEL}-endpoints:${connector} -->`;

const LAST_CHECKED = '_Last checked: ';
const CC_LINE = 'cc @';

/** Whether the drift has something only a person can settle. */
export const needsEndpointsIssue = ({ status, review }: EndpointsDrift): boolean =>
  status === 'unreachable' || status === 'unparsable' || review.length > 0;

const cell = (text: string | undefined): string => (text ? `\`${text}\`` : '—');

const REVIEW_TEXT: Record<ReviewItem['kind'], string> = {
  removed: 'The vendor no longer lists it',
  changed: 'The vendor lists another host',
  'new-domain': 'On a domain `endpoints.json` does not know, so a person has to add the domain',
  unmatched: 'Fits none of the servers in `endpoints.json`',
  'value-rejected': 'The vendor serves it, but the `match` pattern of the variable rejects it',
};

export const renderEndpointsIssue = (
  { connector, displayName, folder, endpoints }: EndpointsDriftEntry,
  {
    owners,
    checkedAt,
    buildUrl,
  }: { owners: readonly string[]; checkedAt: string; buildUrl?: string }
): { title: string; body: string } => {
  const { status, url, review, added, error } = endpoints;
  const file = `${folder}/endpoints.json`;
  const findings =
    status === 'unreachable'
      ? [`The page \`${url}\` didn't load: ${error}`]
      : status === 'unparsable'
        ? [
            `No hosts could be read from \`${url}\`: ${error}`,
            '',
            'The vendor may have moved or redesigned the page. Update the extractor named in `source.extractor`, or point `source.url` at the new page.',
          ]
        : [
            "The hosts in `endpoints.json` differ from the vendor's published ones, in ways the weekly check can't settle:",
            '',
            '| Name | Declared | Vendor | |',
            '|---|---|---|---|',
            ...review.map(
              (item) =>
                `| ${item.key.replace(/[\\|]/g, '\\$&')} | ${cell(item.declared)} | ${cell(item.vendor)} | ${REVIEW_TEXT[item.kind]} |`
            ),
            ...(added.length > 0
              ? [
                  '',
                  `Hosts the vendor added that the refresh PR writes: ${added.map(({ host }) => `\`${host}\``).join(', ')}.`,
                ]
              : []),
          ];
  return {
    title: `[Connector validation] ${displayName}: hosts in endpoints.json differ from the vendor's`,
    body: [
      endpointsMarkerOf(connector),
      `Source: ${url}`,
      '',
      ...findings,
      '',
      '### What to do',
      '',
      `1. Edit \`${file}\`: add, change or remove the hosts (and, for a new domain, the host patterns that allow private platforms on it). Connectors already saved keep the option names they stored, so keep a name even when its host moves.`,
      "2. A difference that is intended, such as a host the vendor doesn't list yet, goes in `source.accepted` with a reason, and is no longer reported.",
      '3. Check the result:',
      '   ```sh',
      `   node scripts/connector_vendor_api --endpoints --connector ${connector.replace(/^\./, '')}`,
      '   ```',
      '',
      `${LAST_CHECKED}${checkedAt}${buildUrl ? ` ([build](${buildUrl}))` : ''}_`,
      ...(owners.length > 0 ? ['', `${CC_LINE}${owners.join(' @')}`] : []),
    ].join('\n'),
  };
};

const findingsOf = (body: string): string =>
  body
    .split('\n')
    .filter((line) => !line.startsWith(LAST_CHECKED) && !line.startsWith(CC_LINE))
    .join('\n')
    .trim();

/** Files, updates and closes the endpoints issues for the entries; nothing is written in a dry run. */
export const surfaceEndpointsDrift = async ({
  entries,
  tracker,
  dryRun,
  ownersOf,
  teamLabelsOf = () => [],
  checkedAt,
  buildUrl,
  log,
}: {
  readonly entries: readonly EndpointsDriftEntry[];
  readonly tracker: IssueTracker;
  readonly dryRun: boolean;
  readonly ownersOf: (connector: string) => readonly string[];
  readonly teamLabelsOf?: (connector: string) => readonly string[];
  readonly checkedAt: string;
  readonly buildUrl?: string;
  readonly log: VendorApiLog;
}): Promise<SurfaceAction[]> => {
  const issues = await tracker.list();
  const write = async (description: string, call: () => Promise<unknown>) => {
    log.info(`${dryRun ? 'Would ' : ''}${description}`);
    if (!dryRun) await call();
  };
  const actions: SurfaceAction[] = [];
  for (const entry of entries) {
    const { connector } = entry;
    const [existing] = issues
      .filter(({ body }) => body.includes(endpointsMarkerOf(connector)))
      .sort(
        (a: DriftIssue, b: DriftIssue) =>
          Number(a.state === 'closed') - Number(b.state === 'closed') || b.number - a.number
      );
    try {
      if (!needsEndpointsIssue(entry.endpoints)) {
        if (existing?.state === 'open') {
          await write(
            `close #${existing.number} (hosts of ${connector} match the vendor)`,
            async () => {
              await tracker.comment(
                existing.number,
                `The hosts of \`${connector}\` match the vendor${buildUrl ? ` in ${buildUrl}` : ''}; closing.`
              );
              await tracker.update(existing.number, { state: 'closed' });
            }
          );
          actions.push({ connector, action: 'closed', issue: existing });
        } else {
          actions.push({ connector, action: 'none' });
        }
        continue;
      }
      const { title, body } = renderEndpointsIssue(entry, {
        owners: ownersOf(connector),
        checkedAt,
        buildUrl,
      });
      const labels = [DRIFT_ISSUE_LABEL, ...teamLabelsOf(connector)];
      if (!existing) {
        let created: DriftIssue | undefined;
        await write(`create an issue for the hosts of ${connector}: ${title}`, async () => {
          created = await tracker.create({ title, body, labels });
        });
        actions.push({ connector, action: 'created', ...(created ? { issue: created } : {}) });
      } else if (existing.state === 'closed') {
        await write(`reopen #${existing.number} for the hosts of ${connector}`, async () => {
          await tracker.update(existing.number, { title, body, state: 'open' });
          await tracker.comment(
            existing.number,
            'The hosts differ from the vendor again; reopening.'
          );
        });
        actions.push({ connector, action: 'reopened', issue: existing });
      } else if (findingsOf(existing.body) !== findingsOf(body) || existing.title !== title) {
        await write(`update #${existing.number} for the hosts of ${connector}`, async () => {
          await tracker.update(existing.number, { title, body });
          await tracker.comment(
            existing.number,
            'The findings changed; the description is updated.'
          );
        });
        actions.push({ connector, action: 'updated', issue: existing });
      } else {
        actions.push({ connector, action: 'unchanged', issue: existing });
      }
    } catch (error) {
      log.warning(`${connector}: ${errorMessage(error)}`);
      actions.push({ connector, action: 'failed', error: errorMessage(error) });
    }
  }
  return actions;
};
