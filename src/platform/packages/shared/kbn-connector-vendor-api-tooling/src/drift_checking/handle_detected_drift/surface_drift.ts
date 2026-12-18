/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorCoverageDocument } from '../../record_connectors/connector_coverage/connector_coverage';
import type {
  ConnectorDrift,
  DriftReportEntry,
  FailedDrift,
  NewerVersionCheck,
} from '../drift_types';
import type { DriftCoverageSummary } from '../drift_coverage';
import { renderCoverageAnnotation, summarizeDriftCoverage } from '../drift_coverage';
import { connectorOf, DRIFT_ISSUE_LABEL, markerOf, reportsNewerVersion } from './issue_marker';
import { findingsOf, renderDriftIssue, renderNewerVersionIssue } from './drift_issue';
import { renderRefreshPr } from './refresh_pr/refresh_pr';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import { errorMessage } from '../../emulator/schema/error_message';
import { refreshOutcomeOf } from '../actions/review_drift';

export interface DriftIssue {
  readonly number: number;
  readonly state: 'open' | 'closed';
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly labels: readonly string[];
}

/** The GitHub calls surfacing needs, against one repository. */
export interface IssueTracker {
  /** Every issue labelled `connector-validation`, open or closed. */
  readonly list: () => Promise<DriftIssue[]>;
  readonly create: (issue: {
    title: string;
    body: string;
    labels: readonly string[];
  }) => Promise<DriftIssue>;
  readonly update: (
    number: number,
    changes: { title?: string; body?: string; state?: 'open' | 'closed' }
  ) => Promise<void>;
  readonly comment: (number: number, body: string) => Promise<void>;
  /** Adds labels to an issue, keeping those it has. */
  readonly addLabels: (number: number, labels: readonly string[]) => Promise<void>;
}

export type SurfaceActionKind =
  | 'created'
  | 'updated'
  | 'reopened'
  | 'closed'
  | 'unchanged'
  | 'refresh'
  | 'none'
  | 'inconclusive'
  | 'failed';

export interface SurfaceAction {
  readonly connector: string;
  readonly action: SurfaceActionKind;
  readonly issue?: { readonly number: number; readonly url: string };
  readonly error?: string;
}

export interface DriftSummary {
  readonly repo: string;
  readonly dryRun: boolean;
  readonly actions: readonly SurfaceAction[];
  /** Connectors whose artifacts a refresh PR should update. */
  readonly refresh: readonly string[];
  /**
   * Of those, the sources the refresh moves to the newer version their vendor names, which the
   * connector passes against, by connector: the source's name and the newer version's URL.
   */
  readonly adopt: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly refreshPrBody: string;
  /** What the check covers, when surfacing was given the coverage report. */
  readonly coverage?: DriftCoverageSummary;
  /** The coverage as Markdown, for the build annotation. */
  readonly coverageAnnotation?: string;
}

export interface SurfaceDriftOptions {
  readonly report: readonly DriftReportEntry[];
  readonly tracker: IssueTracker;
  readonly repo: string;
  /** Reads the issues, but logs what it would write instead of writing it. */
  readonly dryRun: boolean;
  /** The teams owning a connector's folder, without the `@`, mentioned in its issue. */
  readonly ownersOf: (connector: string) => readonly string[];
  /**
   * The `Team:` labels of those teams, given to its issue so the repository's triage doesn't
   * have to guess the team. Labels an issue already has are kept.
   */
  readonly teamLabelsOf?: (connector: string) => readonly string[];
  /** The connectors with vendor API artifacts; open issues of any other are closed. */
  readonly knownConnectors: ReadonlySet<string>;
  /** The build that ran the check, linked from comments. */
  readonly buildUrl?: string;
  /** The coverage report of every connector, which the summary combines with the drift report. */
  readonly coverageDocuments?: readonly ConnectorCoverageDocument[];
  readonly log: VendorApiLog;
}

const isFailed = (entry: DriftReportEntry): entry is FailedDrift => 'error' in entry;

// With the latest specs fine, a newer version the connector passes against is moved to in the
// refresh PR. One it doesn't pass against, or one whose version the connector sends itself,
// which moving would change, gets an issue instead; neither holds back a refresh.
const isAdopting = (entry: ConnectorDrift): boolean =>
  refreshOutcomeOf(entry) !== 'issue' &&
  entry.newer?.validates === true &&
  !entry.newer.sentByConnector;

interface RefreshPlan {
  /** The drift the refresh PR describes for the connector, when it refreshes. */
  readonly drift?: ConnectorDrift;
  /** The sources the refresh moves to a newer version. */
  readonly moved?: NewerVersionCheck['sources'];
}

const refreshPlanOf = (entry: ConnectorDrift): RefreshPlan => {
  const { newer } = entry;
  // Not `outcome`: a connector calling a removed endpoint has an issue, and refreshes meanwhile.
  const refreshes = refreshOutcomeOf(entry) === 'refresh';
  if (isAdopting(entry) && newer?.drift) {
    // The newer versions are compared with the latest specs, which are the committed ones unless
    // the connector refreshes; then its PR describes that refresh, and lists the moves.
    return { drift: refreshes ? entry : newer.drift, moved: newer.sources };
  }
  return refreshes ? { drift: entry } : {};
};

export interface RefreshResults {
  /** Connectors whose move to a newer version failed, refreshed at the version they have. */
  readonly notMoved?: ReadonlySet<string>;
  /** Connectors whose refresh failed, which the PR leaves out. */
  readonly leftOut?: ReadonlySet<string>;
}

/**
 * The refresh PR's description for a drift report: what each refreshed connector's new specs
 * change, and the sources moved to a newer version, as the refresh actually went.
 */
export const renderRefreshPrBody = (
  report: readonly DriftReportEntry[],
  buildUrl?: string,
  { notMoved = new Set(), leftOut = new Set() }: RefreshResults = {}
): string => {
  const refreshed: ConnectorDrift[] = [];
  const moved: Record<string, NewerVersionCheck['sources']> = {};
  for (const entry of report) {
    if (isFailed(entry) || leftOut.has(entry.connector)) {
      continue;
    }
    if (notMoved.has(entry.connector)) {
      if (refreshOutcomeOf(entry) === 'refresh') {
        refreshed.push(entry);
      }
      continue;
    }
    const { drift, moved: sources } = refreshPlanOf(entry);
    if (drift) {
      refreshed.push(drift);
    }
    if (sources) {
      moved[entry.connector] = sources;
    }
  }
  return renderRefreshPr(refreshed, buildUrl, moved);
};

// A release page that didn't load says nothing about a newer version, so an open issue that
// reported one for that source stays open. Any other open issue is judged on the findings alone.
const unsettledByReleasePage = ({ sources }: ConnectorDrift, issue: DriftIssue): boolean =>
  Object.entries(sources).some(
    ([source, { newerVersionError }]) =>
      newerVersionError !== undefined && reportsNewerVersion(issue.body, source)
  );

/**
 * Turns a drift report into GitHub issues: one per connector that needs one, found again by the
 * marker in its body, updated or reopened when the findings change, and closed once the
 * connector no longer needs one or is gone. Connectors that need a refresh are listed for the
 * refresh PR, including those whose only issue is a newer version or a call to an endpoint the
 * vendor removed, and with the sources it moves
 * to a newer version they pass against and don't send themselves.
 */
export const surfaceDrift = async ({
  report,
  tracker,
  repo,
  dryRun,
  ownersOf,
  teamLabelsOf = () => [],
  knownConnectors,
  buildUrl,
  coverageDocuments,
  log,
}: SurfaceDriftOptions): Promise<DriftSummary> => {
  const issues = await tracker.list();
  const build = buildUrl ? ` in ${buildUrl}` : '';
  // Logs the write in a dry run instead of making it.
  const write = async (description: string, call: () => Promise<unknown>) => {
    log.info(`${dryRun ? 'Would ' : ''}${description}`);
    if (!dryRun) {
      await call();
    }
  };

  const actions: SurfaceAction[] = [];
  const refreshed: string[] = [];
  const adopt: Record<string, Record<string, string>> = {};
  for (const entry of report) {
    if (isFailed(entry)) {
      actions.push({ connector: entry.connector, action: 'failed', error: entry.error });
      continue;
    }
    const { connector, outcome } = entry;
    // The open one first, then the latest.
    const [existing] = issues
      .filter(({ body }) => body.includes(markerOf(connector)))
      .sort(
        (a, b) => Number(a.state === 'closed') - Number(b.state === 'closed') || b.number - a.number
      );
    try {
      const { newer } = entry;
      const adopting = isAdopting(entry);
      const newerIssue = outcome !== 'issue' && newer !== undefined && !adopting;
      const { drift, moved } = refreshPlanOf(entry);
      if (moved) {
        adopt[connector] = Object.fromEntries(
          Object.entries(moved).map(([source, { url }]) => [source, url])
        );
      }
      if (drift) {
        refreshed.push(connector);
      }
      if (outcome !== 'issue' && !newerIssue) {
        if (existing?.state === 'open' && unsettledByReleasePage(entry, existing)) {
          actions.push({ connector, action: 'inconclusive', issue: existing });
        } else if (existing?.state === 'open') {
          const finding = adopting
            ? `\`${connector}\` passing against the newer vendor version, which the refresh PR moves to`
            : outcome === 'refresh'
              ? `only changes for \`${connector}\` that the refresh PR picks up`
              : `\`${connector}\` healthy`;
          await write(`close #${existing.number} (found ${finding})`, async () => {
            await tracker.comment(
              existing.number,
              `The drift check found ${finding}${build}; closing.`
            );
            await tracker.update(existing.number, { state: 'closed' });
          });
          actions.push({ connector, action: 'closed', issue: existing });
        } else {
          actions.push({ connector, action: adopting ? 'refresh' : outcome });
        }
        continue;
      }

      // A connector that passes against the latest specs gets an issue only about its newer
      // version: what fails against it, or that the version it sends needs moving too.
      const render = outcome === 'issue' ? renderDriftIssue : renderNewerVersionIssue;
      const { title, body } = render(entry, { owners: ownersOf(connector), buildUrl });
      const teamLabels = teamLabelsOf(connector);
      if (!existing) {
        let created: DriftIssue | undefined;
        await write(`create an issue for ${connector}: ${title}`, async () => {
          created = await tracker.create({
            title,
            body,
            labels: [DRIFT_ISSUE_LABEL, ...teamLabels],
          });
        });
        actions.push({ connector, action: 'created', ...(created ? { issue: created } : {}) });
      } else if (existing.state === 'closed') {
        await write(`reopen #${existing.number} for ${connector}`, async () => {
          await tracker.update(existing.number, { title, body, state: 'open' });
          await tracker.comment(
            existing.number,
            `The drift check found \`${connector}\` drifting again${build}; reopening.`
          );
        });
        actions.push({ connector, action: 'reopened', issue: existing });
      } else if (findingsOf(existing.body) !== findingsOf(body) || existing.title !== title) {
        await write(`update #${existing.number} for ${connector}`, async () => {
          await tracker.update(existing.number, { title, body });
          await tracker.comment(
            existing.number,
            `The drift check found new findings for \`${connector}\`${build}; the description is updated.`
          );
        });
        actions.push({ connector, action: 'updated', issue: existing });
      } else {
        // Only when it was last checked changed: editing the body notifies no one.
        if (existing.body.trim() !== body.trim()) {
          await write(`refresh when #${existing.number} was last checked`, () =>
            tracker.update(existing.number, { body })
          );
        }
        actions.push({ connector, action: 'unchanged', issue: existing });
      }
      // An issue filed before its owners' labels were added, or since moved to another team.
      const missing = existing
        ? teamLabels.filter((label) => !existing.labels.includes(label))
        : [];
      if (existing && missing.length > 0) {
        await write(`label #${existing.number} for ${connector}: ${missing.join(', ')}`, () =>
          tracker.addLabels(existing.number, missing)
        );
      }
    } catch (error) {
      log.warning(`${connector}: ${errorMessage(error)}`);
      actions.push({ connector, action: 'failed', error: errorMessage(error) });
    }
  }

  // A removed connector is in no report, so nothing above would ever close its issue.
  for (const issue of issues) {
    const connector = connectorOf(issue.body);
    if (issue.state !== 'open' || connector === undefined || knownConnectors.has(connector)) {
      continue;
    }
    try {
      await write(`close #${issue.number} (${connector} no longer exists)`, async () => {
        await tracker.comment(
          issue.number,
          `The drift check no longer covers \`${connector}\`${build}; closing.`
        );
        await tracker.update(issue.number, { state: 'closed' });
      });
      actions.push({ connector, action: 'closed', issue });
    } catch (error) {
      log.warning(`${connector}: ${errorMessage(error)}`);
      actions.push({ connector, action: 'failed', error: errorMessage(error) });
    }
  }

  return {
    repo,
    dryRun,
    actions,
    refresh: refreshed,
    adopt,
    refreshPrBody: renderRefreshPrBody(report, buildUrl),
    ...(coverageDocuments ? describeCoverage(coverageDocuments, report) : {}),
  };
};

const describeCoverage = (
  documents: readonly ConnectorCoverageDocument[],
  report: readonly DriftReportEntry[]
): Pick<DriftSummary, 'coverage' | 'coverageAnnotation'> => {
  const coverage = summarizeDriftCoverage(documents, report);
  return { coverage, coverageAnnotation: renderCoverageAnnotation(coverage) };
};
