/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { uniq } from 'lodash';
import { Parser, Walker, isParens } from '@elastic/esql';
import type { ESQLCommand } from '@elastic/esql/types';
import { withAllProjectsRouting } from '@kbn/cps-server-utils';
import { MAX_TEXT_LENGTH } from '../../../../common/detection_signal';
import {
  COLUMN_PROJECTIONS,
  OUTPUT_ONLY_COMMANDS,
  readsTimestamp,
} from '../esql_command_semantics';
import { KNOWN_FAILURES_SETTINGS } from './constants';
import { MINUTE_COUNTS_FIELD, SERIES_FIELD } from './stored_series';

/** Commands that decide which lines a knowledge indicator matches. */
const FILTER_COMMANDS = new Set(['from', 'where']);
/** Lines an evidence query returns, enough to read what failed without flooding the judge. */
const EVIDENCE_LINES = 100;
/**
 * The bounds of the minutes a rule counts, as literals where the data is read, so Elasticsearch
 * narrows the read to them.
 */
const COUNT_END = 'DATE_TRUNC(1 minute, NOW())';
const COUNT_START = `${COUNT_END} - ${KNOWN_FAILURES_SETTINGS.counted_minutes} minutes`;

/**
 * The `FROM` and `WHERE` commands of a match knowledge indicator, as written, or why its lines cannot
 * be counted per minute. `KEEP`, `DROP` and `SORT` are left out: they do not change which lines
 * match, and `KEEP` or `DROP` could remove `@timestamp`. Anything else could (`LIMIT`, `EVAL`
 * shadowing a field, `STATS`), and so could a `SET` header, a subquery in `FROM`, or a time bound of
 * the query's own. A query that does not parse cannot be counted (fail closed).
 */
function getFilterCommands(esql: string): { commands: string[] } | { reason: string } {
  const sliced = sliceCommands(esql);
  return 'reason' in sliced ? sliced : { commands: sliced.filters };
}

/**
 * The commands of a countable knowledge indicator, as written: its filters, which decide what
 * matches, and its `KEEP` and `DROP`, which only choose the fields shown; or why it is not
 * countable. See `getFilterCommands`.
 */
function sliceCommands(
  esql: string
): { filters: string[]; fieldChoice: string[] } | { reason: string } {
  const source = esql.trim();
  // `Parser.parse` never throws; syntax errors land in `errors`.
  const { root, errors } = Parser.parse(source);
  if (!source || errors.length > 0) {
    return { reason: 'does not parse as ES|QL' };
  }
  if (root.header?.length) {
    const headers = uniq(root.header.map(({ name }) => name.toUpperCase()));
    return { reason: `starts with a ${headers.join(', ')} header` };
  }

  const [from] = root.commands;
  if (from?.name !== 'from') {
    return { reason: 'does not start with FROM' };
  }
  // A subquery in `FROM` parses as a `parens` argument and could aggregate before the count.
  if (from.args.some(isParens)) {
    return { reason: 'reads from a subquery' };
  }
  // The parser lowercases command names.
  const names = root.commands.map(({ name }) => name);
  const others = names.filter(
    (name) => !FILTER_COMMANDS.has(name) && !OUTPUT_ONLY_COMMANDS.has(name)
  );
  if (others.length > 0) {
    return {
      reason: `uses ${uniq(others)
        .join(', ')
        .toUpperCase()}, which could change which lines match; only WHERE, KEEP, DROP and SORT can follow FROM`,
    };
  }
  // Without a `WHERE` the rule would count every line of the index, which is no failure.
  if (!names.includes('where')) {
    return { reason: 'has no WHERE, so it would count every line of its index' };
  }

  const kept = root.commands.filter(({ name }) => FILTER_COMMANDS.has(name));
  const reason = getOwnTimeOrParamsReason(kept);
  if (reason) {
    return { reason };
  }

  // Sliced from the source by position, so the conditions run exactly as the indicator wrote them,
  // and a `//` comment between commands is left behind. The parser counts positions in code points,
  // so the source is split into code points first: sliced as UTF-16, an emoji in a quoted message
  // would shift the cut and drop the end of the condition.
  const codePoints = Array.from(source);
  const slice = (commands: ESQLCommand[]) =>
    commands.map(({ location }) => codePoints.slice(location.min, location.max + 1).join(''));
  return {
    filters: slice(kept),
    fieldChoice: slice(root.commands.filter(({ name }) => COLUMN_PROJECTIONS.has(name))),
  };
}

/**
 * Why the kept commands cannot run in the rule, if they bound the query's time or need parameters.
 * With a time bound of its own (`NOW()`, a condition on `@timestamp`), the minutes outside it would
 * count as zero matches and give a false normal level. The rule binds no parameters, so a `?param`
 * would fail every run. Only the kept commands count: an `@timestamp` in a dropped `SORT` or `KEEP`
 * bounds nothing.
 */
function getOwnTimeOrParamsReason(kept: ESQLCommand[]): string | undefined {
  if (kept.some((command) => Walker.params(command).length > 0)) {
    return 'uses ? parameters, which the rule cannot bind';
  }
  const hasOwnTime = kept.some(
    (command) => Walker.hasFunction(command, 'now') || readsTimestamp(command)
  );
  if (hasOwnTime) {
    return 'bounds its own time with NOW() or @timestamp, so the minutes outside it would count as zero matches';
  }
  return undefined;
}

/**
 * Why a match knowledge indicator's lines cannot be counted per minute, or `undefined` when they
 * can; see `getFilterCommands`.
 */
export function getUncountableReason(esql: string): string | undefined {
  const filter = getFilterCommands(esql);
  return 'reason' in filter ? filter.reason : undefined;
}

/**
 * Bump it when a stored count stops meaning what it meant, such as a new bucket size, so the series
 * of the old counts is left behind instead of merged with the new ones.
 */
const COUNT_FORMAT_VERSION = 1;

/** The series key of filters already sliced, so a caller that holds them does not parse again. */
const hashSeries = ({ filters, cpsEnabled }: { filters: string[]; cpsEnabled: boolean }): string =>
  createHash('sha256')
    .update(JSON.stringify([COUNT_FORMAT_VERSION, filters, cpsEnabled]))
    .digest('hex');

/**
 * The series a knowledge indicator's per-minute counts are stored under. It hashes what decides the
 * counts: the indicator's `FROM` and `WHERE` as written, and whether the query reaches every linked
 * project. Not the rule id, the indicator id or the tuned settings: two indicators with the same
 * filter share one series, and the readings and open event of a rule replaced for a tuned setting
 * carry over to the new rule. Its stored counts do not: the read keeps only the watched rules'
 * documents, so the series warms up and the backfill counts its window again.
 *
 * @throws Error when the indicator cannot be counted, as {@link compileKnownFailureQuery} does.
 */
export function getKnownFailureSeriesKey({
  esql,
  cpsEnabled,
}: {
  esql: string;
  cpsEnabled: boolean;
}): string {
  return hashSeries({ filters: getCountableCommands(esql).filters, cpsEnabled });
}

/**
 * Compiles a match knowledge indicator into the Known failures rule query. The rule only counts;
 * the generator measures and decides. It counts the indicator's lines per minute over the closed
 * minutes below the one still open, empty minutes as zero, and returns exactly one row:
 * - `newest_minute_counts`: those minutes, oldest first, as `<minute start>=<count>` strings;
 * - `series`: the key the counts are stored under, see {@link getKnownFailureSeriesKey}.
 *
 * It reads only these minutes, so a run costs the same whatever the window the generator analyses.
 * One row, because Alerting v2 stores every returned row as its own document. Zero-filled, so a row
 * comes back on every run, and a missing minute means the rule did not run.
 *
 * The knowledge indicator's id names the first stage, so two indicators with the same filters get
 * different queries, and so rules of their own; they still store one series.
 *
 * @throws Error when the indicator cannot be counted; check with {@link getUncountableReason} first.
 */
export function compileKnownFailureQuery({
  knowledgeIndicatorId,
  esql,
  cpsEnabled,
}: {
  knowledgeIndicatorId: string;
  esql: string;
  cpsEnabled: boolean;
}): string {
  const filter = getFilterCommands(esql);
  if ('reason' in filter) {
    throw new Error(`Known failures cannot count this knowledge indicator: it ${filter.reason}`);
  }

  const { counted_minutes: countedMinutes } = KNOWN_FAILURES_SETTINGS;

  const query = toQuery([
    {
      // Quoted: an id may hold a line break, which would end the comment and run the rest as ES|QL.
      comment: `Knowledge indicator ${JSON.stringify(knowledgeIndicatorId)}, as written.`,
      commands: filter.commands,
    },
    {
      comment: `Its matches per minute over the last ${countedMinutes} closed minutes, empty minutes as 0.`,
      commands: [
        `WHERE @timestamp >= ${COUNT_START} AND @timestamp < ${COUNT_END}`,
        `STATS count = COUNT(*) BY minute = BUCKET(@timestamp, ${countedMinutes}, ${COUNT_START}, ${COUNT_END}, {"include_empty_buckets": true})`,
      ],
    },
    {
      comment: 'One row: the minutes, oldest first, and the series they are stored under.',
      commands: [
        'EVAL minute_count = CONCAT(TO_STRING(minute), "=", TO_STRING(count))',
        `STATS ${MINUTE_COUNTS_FIELD} = MV_SORT(VALUES(minute_count))`,
        `EVAL ${SERIES_FIELD} = ${JSON.stringify(
          hashSeries({ filters: filter.commands, cpsEnabled })
        )}`,
      ],
    },
  ]);

  return withProjectRouting({ query, cpsEnabled });
}

/** What every evidence query reads: the knowledge indicator's filters over `[from, to)`. */
interface EvidenceRange {
  esql: string;
  /** Epoch milliseconds. */
  from: number;
  /** Epoch milliseconds. */
  to: number;
  cpsEnabled: boolean;
}

/**
 * The newest lines the knowledge indicator matched over `[from, to)`, with literal timestamps, so
 * the judge can run it later and read what failed. Its `KEEP` and `DROP` come after the cap, so the
 * lines show the fields the indicator chose, and a `KEEP` without `@timestamp` cannot break the sort.
 * When they would take the query past what a signal stores, the matches per minute stand in: the
 * rule's length check does not count them, a reading with a longer query would be dropped whole,
 * and the lines without them would show fields the indicator chose to leave out.
 *
 * @throws Error when the indicator cannot be counted, as {@link compileKnownFailureQuery} does.
 */
export function compileEvidenceQuery({ esql, from, to, cpsEnabled }: EvidenceRange): string {
  const { filters, fieldChoice } = getCountableCommands(esql);
  const evidence = withProjectRouting({
    query: [
      ...filters,
      toTimeRange({ from, to }),
      'SORT @timestamp DESC',
      `LIMIT ${EVIDENCE_LINES}`,
      ...fieldChoice,
    ].join('\n| '),
    cpsEnabled,
  });
  return evidence.length <= MAX_TEXT_LENGTH
    ? evidence
    : compileCountEvidenceQuery({ esql, from, to, cpsEnabled, bucketMinutes: 1 });
}

/**
 * The knowledge indicator's matches per `bucketMinutes` over `[from, to)`, with literal timestamps,
 * so the judge sees how far a rise stands above the level before it without reading every line.
 * Newest minutes first: the reader holds only the first rows, so they are the ones that include the rise.
 *
 * @throws Error when the indicator cannot be counted, as {@link compileKnownFailureQuery} does.
 */
export function compileCountEvidenceQuery({
  bucketMinutes,
  ...range
}: EvidenceRange & { bucketMinutes: number }): string {
  const { filters } = getCountableCommands(range.esql);
  return withProjectRouting({
    query: [
      ...filters,
      toTimeRange(range),
      // Empty periods as 0, so the quiet before a rise shows.
      `STATS matches = COUNT(*) BY period = BUCKET(@timestamp, ${bucketMinutes} minutes, "${toIso(
        range.from
      )}", "${toIso(range.to)}", {"include_empty_buckets": true})`,
      'SORT period DESC',
    ].join('\n| '),
    cpsEnabled: range.cpsEnabled,
  });
}

/**
 * The first line of the knowledge indicator's index from `from` on, and before `to` when given,
 * whatever it matches, to tell when the source's data begins. Sorted and capped at one line, so
 * Elasticsearch reads one document, not the window.
 *
 * @throws Error when the indicator cannot be counted, as {@link compileKnownFailureQuery} does.
 */
export function compileDataStartQuery({
  esql,
  from,
  to,
  cpsEnabled,
}: Omit<EvidenceRange, 'to'> & { to?: number }): string {
  const [fromCommand] = getCountableCommands(esql).filters;
  return withProjectRouting({
    query: [
      fromCommand,
      to === undefined ? `WHERE @timestamp >= "${toIso(from)}"` : toTimeRange({ from, to }),
      'SORT @timestamp',
      'LIMIT 1',
      'KEEP @timestamp',
    ].join('\n| '),
    cpsEnabled,
  });
}

/**
 * A stored history (a {@link compileCountEvidenceQuery} and its {@link compileDataStartQuery}) cut
 * to at most the last `spanMs`. The data start stays `dataStartLeadMs` before the first bucket.
 * A request for the full planned span reuses the original queries.
 */
export function limitHistoryQueries({
  countsQuery,
  dataStartQuery,
  spanMs,
  dataStartLeadMs,
}: {
  countsQuery: string;
  dataStartQuery: string;
  spanMs: number;
  dataStartLeadMs: number;
}): { countsQuery: string; dataStartQuery: string } | undefined {
  const [, storedFrom, storedTo] =
    countsQuery.match(/BUCKET\(@timestamp, \d+ minutes, "([^"]+)", "([^"]+)"/) ?? [];
  const from = Math.max(Date.parse(storedFrom), Date.parse(storedTo) - spanMs);
  if (!(from < Date.parse(storedTo))) return undefined;
  if (from === Date.parse(storedFrom)) return { countsQuery, dataStartQuery };

  // The compiled range and bucket follow the indicator's own filters, so each is the last match.
  const shortCounts = [
    [`WHERE @timestamp >= "${storedFrom}"`, `WHERE @timestamp >= "${toIso(from)}"`],
    [`minutes, "${storedFrom}"`, `minutes, "${toIso(from)}"`],
  ].reduce<string | undefined>(
    (query, [stored, shorter]) => query && replaceLast(query, stored, shorter),
    countsQuery
  );
  const [storedStart] = dataStartQuery.match(/WHERE @timestamp >= "[^"]+"/) ?? [];
  const shortStart =
    storedStart &&
    replaceLast(
      dataStartQuery,
      storedStart,
      `WHERE @timestamp >= "${toIso(from - dataStartLeadMs)}"`
    );
  return shortCounts && shortStart
    ? { countsQuery: shortCounts, dataStartQuery: shortStart }
    : undefined;
}

/** Keep the stored rise window and filters while measuring both sides in minutes. */
export const toMinuteSeries = (query: string): string | undefined => {
  const bucket = 'BY period = BUCKET(@timestamp, ';
  const start = query.lastIndexOf(bucket);
  if (start < 0) return undefined;
  const offset = start + bucket.length;
  const suffix = query.slice(offset);
  if (!/^\d+ minutes,/.test(suffix)) return undefined;
  return query.slice(0, offset) + suffix.replace(/^\d+/, '1');
};

function replaceLast(text: string, search: string, replacement: string): string | undefined {
  const at = text.lastIndexOf(search);
  return at === -1
    ? undefined
    : `${text.slice(0, at)}${replacement}${text.slice(at + search.length)}`;
}

function getCountableCommands(esql: string) {
  const commands = sliceCommands(esql);
  if ('reason' in commands) {
    throw new Error(`Known failures cannot count this knowledge indicator: it ${commands.reason}`);
  }
  return commands;
}

function toTimeRange({ from, to }: { from: number; to: number }): string {
  return `WHERE @timestamp >= "${toIso(from)}" AND @timestamp < "${toIso(to)}"`;
}

function toIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

// Elasticsearch rejects the setting when cross-project search is off, so it goes in only when on.
function withProjectRouting({ query, cpsEnabled }: { query: string; cpsEnabled: boolean }) {
  return cpsEnabled ? withAllProjectsRouting(query) : query;
}

/**
 * One command per line, each stage under a `//` line saying what it does, so the query reads in the
 * rules UI. Every command starts its own line, so a condition that ends in a `//` comment cannot
 * swallow the next pipe.
 */
function toQuery(stages: Array<{ comment: string; commands: string[] }>): string {
  return stages
    .flatMap(({ comment, commands }, stageIndex) => [
      `// ${comment}`,
      ...commands.map((command, index) =>
        stageIndex === 0 && index === 0 ? command : `| ${command}`
      ),
    ])
    .join('\n');
}
