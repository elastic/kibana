/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import chalk from 'chalk';
import CliTable3 from 'cli-table3';
import dedent from 'dedent';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  compareByFailedBuilds,
  describeScope,
  formatCounts,
  recentBuildsRule,
  scopeKey,
  type FlakyTestBranchStats,
  type FlakyTestClassification,
  type FlakyTestEntry,
  type FlakyTestReport,
} from '../reporting/flaky_tests';

/**
 * Width of the buildkite-agent PTY, which is also the screen width Buildkite's log renderer
 * emulates: wider lines wrap in the log view. Used when stdout is not a terminal.
 */
export const DEFAULT_TERMINAL_WIDTH = 160;
// Past this the flexible columns only get emptier; keep the table readable on wide terminals
const MAX_LAYOUT_WIDTH = 220;
// Border and padding the summary panel adds around the table
const PANEL_OVERHEAD = 4;
// Columns whose content barely varies get fixed widths so the remaining ones can be sized exactly
const FIXED_COL_WIDTHS = {
  rank: 5,
  framework: 12, // `playwright`
  failedBuilds: 15, // the header is the widest cell
  flakiest: 15, // e.g. `8.19 (100.0%)`
  latest: 13, // e.g. `interrupted`
};
const COLUMN_COUNT = 8;
const MIN_FLEX_COL_WIDTH = 20;

/** Widths of the columns that absorb whatever the terminal has left after the fixed ones. */
export interface FlexColumnWidths {
  owners: number;
  title: number;
  file: number;
}

/** `process.stdout.columns` when stdout is a terminal, otherwise the Buildkite width. */
export const terminalWidth = (columns: number | undefined = process.stdout.columns): number =>
  Number.isInteger(columns) && columns !== undefined && columns > 0
    ? columns
    : DEFAULT_TERMINAL_WIDTH;

/**
 * Splits the width left over by the fixed columns, borders and panel between owners, title and
 * file so the whole panel fits in `width`. Columns never go below `MIN_FLEX_COL_WIDTH`, which
 * on very narrow terminals means the table wraps rather than becoming unreadable.
 */
export const flexColumnWidths = (width: number): FlexColumnWidths => {
  const fixed =
    Object.values(FIXED_COL_WIDTHS).reduce((sum, colWidth) => sum + colWidth, 0) +
    (COLUMN_COUNT + 1) + // vertical borders
    PANEL_OVERHEAD;
  const flexible = Math.max(Math.min(width, MAX_LAYOUT_WIDTH) - fixed, 3 * MIN_FLEX_COL_WIDTH);
  const owners = Math.max(MIN_FLEX_COL_WIDTH, Math.floor(flexible * 0.3));
  const title = Math.max(MIN_FLEX_COL_WIDTH, Math.floor((flexible - owners) / 2));
  const file = Math.max(MIN_FLEX_COL_WIDTH, flexible - owners - title);
  return { owners, title, file };
};

// cell padding takes 2 columns
const contentWidth = (colWidth: number): number => colWidth - 2;

/**
 * cli-table3 only wraps on whitespace and truncates anything longer, so break paths on `/` and
 * owner handles on `-` ourselves, keeping the separator at the end of the broken line. A single
 * segment longer than the width is split hard rather than truncated.
 */
export const wrapOn = (text: string, separator: string, width: number): string => {
  const lines: string[] = [];
  let current = '';
  const flush = () => {
    for (let start = 0; start < current.length; start += width) {
      lines.push(current.slice(start, start + width));
    }
    current = '';
  };
  // every segment but the last carries its separator so line lengths account for it
  const segments = text.split(separator);
  const parts = segments.map((segment, index) =>
    index < segments.length - 1 ? `${segment}${separator}` : segment
  );
  for (const part of parts) {
    if (current && current.length + part.length > width) {
      flush();
    }
    current += part;
  }
  flush();
  return lines.join('\n');
};

/** Coarse relative age such as `5m ago`, `3h ago` or `2d ago`. */
export const formatAge = (from: Date, to: Date): string => {
  const minutes = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / (24 * 60))}d ago`;
};

const formatRate = (rate: number): string => `${(rate * 100).toFixed(1)}%`;

/** `3 failed of a branch's newest 15 builds qualify a test too`, or `off`. */
const recentBuildsLine = (thresholds: FlakyTestReport['thresholds']): string => {
  const rule = recentBuildsRule(thresholds);
  return rule
    ? `${rule.minRecentFailedBuilds} failed of a branch's newest ${rule.recentBuilds} builds ` +
        `qualify a test too`
    : 'off';
};

/**
 * Branch with the highest build failure rate. Branches with fewer builds than `minBuilds` only
 * count when no branch has enough, so one failure on a barely exercised branch does not win.
 * Only checks `minBuilds`, so it is just the fallback for reports written before the branch a
 * test qualified on was recorded; see `qualifyingBranch`.
 */
export const flakiestBranch = (
  byBranch: FlakyTestEntry['byBranch'],
  minBuilds: number
): FlakyTestBranchStats | undefined => {
  const exercised = byBranch.filter((stats) => stats.builds >= minBuilds);
  return [...(exercised.length > 0 ? exercised : byBranch)].sort(
    (a, b) => b.buildFailRate - a.buildFailRate
  )[0];
};

/**
 * Stats of the branch the test qualified on, which is what the thresholds were checked against.
 * The per-branch row carries the latest run; should it be missing, the recorded counts are shown
 * on their own. Reports written before `flakiestBranch` existed fall back to `flakiestBranch()`.
 */
export const qualifyingBranch = (
  entry: Pick<FlakyTestEntry, 'byBranch' | 'flakiestBranch'>,
  minBuilds: number
): FlakyTestBranchStats | undefined => {
  if (!entry.flakiestBranch) {
    return flakiestBranch(entry.byBranch, minBuilds);
  }
  const key = scopeKey(entry.flakiestBranch);
  return entry.byBranch.find((stats) => scopeKey(stats) === key) ?? entry.flakiestBranch;
};

const formatFlakiestBranch = (flakiest: FlakyTestBranchStats | undefined): string =>
  flakiest ? `${describeScope(flakiest)} (${formatRate(flakiest.buildFailRate)})` : '-';

/** Latest run on the flakiest branch, falling back to the latest run on any branch. */
const formatLatestRun = (
  entry: FlakyTestEntry,
  flakiest: FlakyTestBranchStats | undefined,
  now: Date
): string => {
  const latestRun = flakiest?.latestRun ?? entry.latestRun;
  return latestRun ? `${latestRun.status}\n${formatAge(latestRun.timestamp, now)}` : '-';
};

/** Groups entries by file, preserving the order in which files first appear. */
export const groupByFile = <T extends { entry: Pick<FlakyTestEntry, 'filePath'> }>(
  items: readonly T[]
): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const { filePath } = item.entry;
    groups.set(filePath, [...(groups.get(filePath) ?? []), item]);
  }
  return groups;
};

/** A test together with the list of the report it came from. */
export interface ClassifiedEntry {
  entry: FlakyTestEntry;
  classification: FlakyTestClassification;
}

const CLASSIFICATION_COLOR: Record<FlakyTestClassification, (text: string) => string> = {
  flaky: chalk.yellow,
  'consistently-failing': chalk.red,
};

const colorize = (classification: FlakyTestClassification, text: string | number): string =>
  CLASSIFICATION_COLOR[classification](String(text));

/** Both report lists as one ranking, so the table can show the worst offenders of either kind. */
export const classifiedEntries = (
  report: Pick<FlakyTestReport, 'flaky' | 'consistentlyFailing'>
): ClassifiedEntry[] =>
  [
    ...report.flaky.map((entry) => ({ entry, classification: 'flaky' as const })),
    ...report.consistentlyFailing.map((entry) => ({
      entry,
      classification: 'consistently-failing' as const,
    })),
  ].sort((a, b) => compareByFailedBuilds(a.entry, b.entry));

/**
 * Renders the top-ranked tests one per row, with the tests of the same file kept together (in
 * order of first appearance) under a single spanning file cell so whole-suite failures stand out.
 * Rank and title are yellow for flaky tests and red for consistently failing ones.
 */
export const buildTopFailingTable = (
  top: readonly ClassifiedEntry[],
  all: readonly ClassifiedEntry[],
  minBuilds: number,
  now: Date,
  widths: FlexColumnWidths = flexColumnWidths(terminalWidth())
): CliTable3.Table => {
  const table = new CliTable3({
    head: ['#', 'Framework', 'Owners', 'Failed builds', 'Flakiest', 'Latest', 'Test', 'File'],
    colWidths: [
      FIXED_COL_WIDTHS.rank,
      FIXED_COL_WIDTHS.framework,
      widths.owners,
      FIXED_COL_WIDTHS.failedBuilds,
      FIXED_COL_WIDTHS.flakiest,
      FIXED_COL_WIDTHS.latest,
      widths.title,
      widths.file,
    ],
    // the default red header would clash with red meaning "consistently failing"
    style: { head: ['bold'] },
    wordWrap: true,
  });
  const qualifyingPerFile = groupByFile(all);

  let rank = 0;
  for (const [filePath, entries] of groupByFile(top)) {
    const notShown = (qualifyingPerFile.get(filePath)?.length ?? 0) - entries.length;
    const fileCell: CliTable3.Cell = {
      rowSpan: entries.length,
      content: [
        wrapOn(filePath, '/', contentWidth(widths.file)),
        notShown > 0 ? `(+${notShown} more in this file)` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    };

    entries.forEach(({ entry, classification }, index) => {
      rank += 1;
      const flakiest = qualifyingBranch(entry, minBuilds);
      table.push([
        colorize(classification, rank),
        entry.framework,
        entry.owners.map((owner) => wrapOn(owner, '-', contentWidth(widths.owners))).join('\n') ||
          '-',
        `${entry.failedBuilds}/${entry.builds}`,
        !flakiest && entry.pullRequestFailures
          ? `${entry.pullRequestFailures.headRefs.length} PRs`
          : formatFlakiestBranch(flakiest),
        formatLatestRun(entry, flakiest, now),
        colorize(classification, entry.title),
        // later rows are laid out around the spanning cell, so only the first row carries it
        ...(index === 0 ? [fileCell] : []),
      ]);
    });
  }

  return table;
};

/**
 * Writes a panel with the report window, scope, totals and the top failing tests to the log,
 * sized to fit `width` columns.
 */
export const displaySummary = (
  report: FlakyTestReport,
  limit: number,
  log: ToolingLog,
  width: number = terminalWidth()
): void => {
  const { window, scope, thresholds, summary } = report;
  const flakyByFramework = formatCounts(summary.flakyByFramework);
  const flakyByBranch = formatCounts(summary.flakyByBranch);

  const prRule =
    thresholds.minFailedPRs && scope.classifications.includes('flaky')
      ? `\n          PR rule per suite : ${thresholds.minFailedPRs} distinct PRs in ${thresholds.prLookbackDays ?? window.lookbackDays}d, at least 2 with a merge base at most 24h old at failure`
      : '';
  const panel = new CliTable3();
  panel.push(
    [{ content: 'Flaky tests summary', hAlign: 'center' }],
    [
      dedent(`\
        Window
          From     : ${window.from.toISOString()}
          To       : ${window.to.toISOString()}
          Lookback : ${window.lookbackDays}d
        `),
    ],
    [
      dedent(`\
        Scope
          Pipelines       : ${scope.pipelines.join(', ') || 'any'}
          Branches        : ${scope.branches.join(', ') || 'any'}
          Frameworks      : ${scope.frameworks.join(', ')}
          Classifications : ${scope.classifications.join(', ')}
        `),
    ],
    [
      dedent(`\
        Thresholds (per branch: one branch must clear all three on its own)
          Min builds        : ${thresholds.minBuilds} (builds the branch ran the test in)
          Min failed builds : ${thresholds.minFailedBuilds} (builds the branch failed the test in)
          Min fail rate     : ${formatRate(
            thresholds.minFailRate
          )} (failed / all builds on the branch)
          Recent builds     : ${recentBuildsLine(thresholds)}${prRule}
          Max tests         : ${thresholds.maxTests} per list
          Flaky                = qualifying test with at least one pass or in-run retry recovery
          Consistently failing = qualifying test that never passed in the window
          Ranking              = failed builds, then fail rate on the flakiest branch, then latest failure
        `),
    ],
    [
      dedent(`\
        Results
          Flaky                : ${summary.totalFlaky}${
            flakyByFramework ? ` (${flakyByFramework})` : ''
          }${
            flakyByBranch
              ? `\n          Flaky by branch      : ${flakyByBranch} (branch each test qualified on)`
              : ''
          }
          Consistently failing : ${summary.totalConsistentlyFailing}
        `),
    ]
  );

  const all = classifiedEntries(report);
  const top = all.slice(0, limit);
  if (top.length > 0) {
    const legend = `${chalk.yellow('flaky')}, ${chalk.red('consistently failing')}`;
    panel.push([
      `Top ${top.length} failing tests by failed builds (${legend})\n${buildTopFailingTable(
        top,
        all,
        report.thresholds.minBuilds,
        report.generatedAt,
        flexColumnWidths(width)
      ).toString()}`,
    ]);
  }

  log.write('\n');
  log.write(panel.toString());
};
