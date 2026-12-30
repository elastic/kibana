/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { DAY_MS, HOUR_MS } from '../../../../common/time';
import { limitHistoryQueries } from '../../strategies/known_failures/compile_known_failure_query';
import {
  readColumnNames,
  runEsqlQuery,
  runGrounding,
  toRecords,
  toUnknownField,
} from '../queries/run_esql_query';
import type { EsqlCell, GroundingFailure, GroundingRun } from '../queries/run_esql_query';
import {
  composeGroups,
  composeExamples,
  composeNewestRows,
  composePatterns,
  readExample,
} from '../queries/compose_queries';
import { GROUNDING_BOUNDS } from '../grounding_limits';
import { fitSummaryToBudget } from '../fit_grounding_result';
import { createEvidenceRowReference } from '../evidence_row_reference';
import { toHistoryDigest, toSeriesDigest } from './series_digest';
import type {
  ColumnGroup,
  GroundingError,
  GroundingOutcome,
  HistoryRead,
  LogExample,
  LogPattern,
  LogSummary,
  PatternsState,
  ResolvedScope,
  SeriesRead,
  EvidenceHistoryOutcome,
  SummaryOutcome,
} from '../types';

type ReadRun = Extract<GroundingRun, { result: 'read' }>;

/** Text columns to group when neither the agent nor the indicator names one, in this order. */
const TEXT_FIELD_FALLBACKS = ['message', 'body.text'];
const EXAMPLE_FIELDS = ['service.name', 'trace.id', 'transaction.id', 'http.request.id'];

interface Aggregates {
  total: number;
  /** Lines that meet the scope's `failing` pairs; only a totals read of such a scope has it. */
  reach?: { failing: number; ref: string; query: string };
  withoutField?: number;
  firstSeen?: string;
  lastSeen?: string;
  patterns: Array<Omit<LogPattern, 'ref'>>;
  examples: Array<Omit<LogExample, 'ref'>>;
  query: string;
  partial: boolean;
}

const asCells = (cell: EsqlCell | undefined): EsqlCell[] => {
  if (cell === undefined || cell === null) return [];
  return Array.isArray(cell) ? [...cell] : [cell];
};

const asText = (cell: EsqlCell | undefined): string | undefined => {
  const [first] = asCells(cell);
  return typeof first === 'string' || typeof first === 'number' ? String(first) : undefined;
};

const byTime = (a: string, b: string): number => Date.parse(a) - Date.parse(b);

/** The first and last time seen over rows that carry them. */
const spanOf = (firsts: string[], lasts: string[]): { firstSeen?: string; lastSeen?: string } => ({
  ...(firsts.length > 0 ? { firstSeen: [...firsts].sort(byTime)[0] } : {}),
  ...(lasts.length > 0 ? { lastSeen: [...lasts].sort(byTime).reverse()[0] } : {}),
});

/**
 * The rows of a grouped, examples or totals read. Each row carries `count` and, when the lines keep
 * a time, `first_seen` and `last_seen`; a grouped row also a `pattern` and an `example`, an
 * examples row `examples`.
 */
const toAggregates = (run: ReadRun, contextFields: string[] = []): Aggregates => {
  const records = toRecords(run.table);
  const counts = records.map(({ count }) => (typeof count === 'number' ? count : 0));
  const failingCounts = records.flatMap(({ failing }) =>
    typeof failing === 'number' ? failing : []
  );
  return {
    total: counts.reduce((sum, count) => sum + count, 0),
    ...(failingCounts.length > 0
      ? {
          reach: {
            failing: failingCounts.reduce((sum, count) => sum + count, 0),
            ref: createEvidenceRowReference({ query: run.query, index: 1 }),
            query: run.query,
          },
        }
      : {}),
    ...spanOf(
      records.flatMap(({ first_seen: seen }) => asText(seen) ?? []),
      records.flatMap(({ last_seen: seen }) => asText(seen) ?? [])
    ),
    patterns: records.flatMap((record) => {
      const [pattern, firstSeen, lastSeen, example] = [
        asText(record.pattern),
        asText(record.first_seen),
        asText(record.last_seen),
        asText(record.example),
      ];
      return pattern === undefined || typeof record.count !== 'number'
        ? []
        : [
            {
              pattern,
              count: record.count,
              ...(firstSeen !== undefined ? { first_seen: firstSeen } : {}),
              ...(lastSeen !== undefined ? { last_seen: lastSeen } : {}),
              ...(example !== undefined ? readExample(example, contextFields) : {}),
            },
          ];
    }),
    examples: records.flatMap(({ examples }) =>
      asCells(examples).flatMap((cell) =>
        typeof cell === 'string' ? [readExample(cell, contextFields)] : []
      )
    ),
    query: run.query,
    partial: run.partial,
  };
};

/**
 * A text field read with the scope's exact count and span. A grouped read cannot give them: it is
 * cut at its limit, and counts a line once per value of a multi-value field.
 */
const withExactCounts = (grouping: Aggregates, counted: ReadRun): Aggregates => {
  const { total, reach, firstSeen, lastSeen } = toAggregates(counted);
  const [{ without_field: withoutField } = {}] = toRecords(counted.table);
  return {
    ...grouping,
    total,
    ...(reach === undefined ? {} : { reach }),
    firstSeen,
    lastSeen,
    ...(typeof withoutField === 'number' && withoutField > 0 ? { withoutField } : {}),
    partial: grouping.partial || counted.partial,
  };
};

/** Prefer context and short field paths over deeply nested metadata on wide sources. */
const groupColumns = (names: string[]): ColumnGroup[] => {
  const groups = new Map<string, string[]>();
  names.sort().forEach((name) => {
    const dot = name.indexOf('.');
    const [prefix, rest] = dot === -1 ? ['', name] : [name.slice(0, dot), name.slice(dot + 1)];
    groups.set(prefix, [...(groups.get(prefix) ?? []), rest]);
  });
  return [...groups].map(([prefix, grouped]) => ({ prefix, names: grouped }));
};

interface GroupedLogs {
  group_by: readonly string[];
  groups: Array<{ ref: string; values: EsqlCell[]; count: number; failing?: number }>;
  truncated: boolean;
}

export const groupLogs = async ({
  scope,
  fields,
  esClient,
  logger,
}: {
  scope: ResolvedScope;
  fields: readonly string[];
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<GroundingOutcome<GroupedLogs>> => {
  const mapped = await readColumnNames({ scope, esClient, logger });
  if ('result' in mapped) return toError(mapped);
  const missing = fields.find((name) => !mapped.names.includes(name));
  if (missing && !mapped.partial) return toUnknownField(missing, mapped.names);
  const run = await runGrounding({
    esClient,
    logger,
    label: 'grouped counts',
    toQuery: () => composeGroups(scope, fields),
  });
  if (run.result === 'error') return toError(run);
  const partial = mapped.partial || run.partial ? { partial: true as const } : {};
  const rows = toRecords(run.table);
  if (!rows.length) return { status: 'empty', ...partial };
  const groups: GroupedLogs['groups'] = [];
  for (const [index, row] of rows.slice(0, GROUNDING_BOUNDS.max_groups).entries()) {
    if (
      typeof row.count !== 'number' ||
      (scope.failing?.length && typeof row.failing !== 'number')
    ) {
      return { status: 'error', reason: 'Missing grouped counts.' };
    }
    groups.push({
      ref: createEvidenceRowReference({ query: run.query, index: index + 1 }),
      values: fields.map((_, i) => row[`key${i + 1}`] ?? null),
      count: row.count,
      ...(typeof row.failing === 'number' ? { failing: row.failing } : {}),
    });
  }
  while (groups.length) {
    const result = {
      status: 'found' as const,
      ...partial,
      group_by: fields,
      groups,
      truncated: rows.length > groups.length,
    };
    if (JSON.stringify(result).length <= GROUNDING_BOUNDS.max_result_chars) return result;
    groups.pop();
  }
  return {
    status: 'error',
    reason: 'Group values exceed the response budget. Choose a smaller field.',
  };
};

const toError = ({ message }: GroundingFailure): GroundingError => ({
  status: 'error',
  reason: message,
});

/**
 * The first look at a scope: lines, span, message patterns with an example each, the names of the
 * columns that hold a value and, for a series item, its digest. Reads the newest lines to learn the
 * columns and the text field, then the patterns.
 */
export const summarizeLogs = async ({
  scope,
  field,
  esClient,
  logger,
  abortSignal,
  historyAbortSignal,
}: {
  scope: ResolvedScope;
  /** The text column to group; the scope's own text filter, `message` or `body.text` when left out. */
  field?: string;
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
  historyAbortSignal?: AbortSignal;
}): Promise<SummaryOutcome> => {
  // Started with the first lines read and awaited on every path, so a failed read keeps the series
  // and the history. Both run beside the lines, so the answer waits no longer than the slowest.
  // A named field is a second look at the same item, whose first look returned both already.
  const seriesReading: ReturnType<typeof readSeriesAndHistory> =
    field === undefined
      ? readSeriesAndHistory({ scope, esClient, logger, abortSignal, historyAbortSignal })
      : Promise.resolve({ series: { partial: false }, history: undefined });
  const newest = await runGrounding({
    esClient,
    logger,
    toQuery: () => composeNewestRows(scope),
    columnsOnly: true,
    label: 'summary newest lines',
    abortSignal,
  });
  if (newest.result === 'error') {
    return { ...toError(newest), ...toPartialSeriesRead(await seriesReading) };
  }
  const columnNames = (newest.table.columns ?? []).map(({ name }) => name);
  const hasTimestamp = columnNames.includes('@timestamp');
  const namedField =
    field ??
    scope.textFilterField ??
    TEXT_FIELD_FALLBACKS.find((name) => columnNames.includes(name));
  let mappedFields: string[] = [];
  // Set by an incomplete column read, or by a pattern read the summary does not use.
  let discoveryPartial = false;
  if (namedField === undefined) {
    // The newest lines may all lack a text column that older lines carry, so ask the mapping.
    const mapped = await readColumnNames({ scope, esClient, logger, abortSignal });
    if ('result' in mapped) {
      return { ...toError(mapped), ...toPartialSeriesRead(await seriesReading) };
    }
    mappedFields = TEXT_FIELD_FALLBACKS.filter((name) => mapped.names.includes(name));
    discoveryPartial = mapped.partial;
  }
  const contextFields = EXAMPLE_FIELDS.filter(
    (name) => name !== namedField && columnNames.includes(name)
  );
  const preferred = new Set([...contextFields, namedField, '@timestamp']);
  const suggestions = columnNames
    .sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)) || a.length - b.length)
    .slice(0, GROUNDING_BOUNDS.max_summary_columns);

  const params = {
    scope,
    contextFields,
    explicitField: field !== undefined,
    hasTimestamp,
    esClient,
    logger,
    abortSignal,
    onDiscardedPartial: () => {
      discoveryPartial = true;
    },
  };
  const readText = async () => {
    if (namedField === undefined) {
      // With no text in any mapped field, the counts and span alone are the answer.
      return (
        (await readFirstWithText(mappedFields, params)) ?? {
          textField: undefined,
          grouping: await readAggregates(params),
        }
      );
    }
    const grouping = await readAggregates({ ...params, textField: namedField });
    const named = { textField: namedField, grouping };
    // The indicator's filter can name a column these lines leave empty while another holds the text.
    const fromFilter = field === undefined && namedField === scope.textFilterField;
    if (!fromFilter || 'status' in grouping || hasText(grouping.aggregates)) return named;
    // A scope with no lines has no text in any column.
    if (grouping.aggregates.total === 0) return named;
    // Only a mapped column can hold the text, and a failed column read must not lose the named answer.
    const mapped = await readColumnNames({ scope, esClient, logger, abortSignal });
    if ('result' in mapped) return named;
    discoveryPartial ||= mapped.partial;
    const fallback = await readFirstWithText(
      TEXT_FIELD_FALLBACKS.filter((name) => name !== namedField && mapped.names.includes(name)),
      params
    );
    // The named field was read, so a failed look at another column must not lose that answer.
    if (fallback === undefined || 'status' in fallback.grouping) return named;
    discoveryPartial ||= grouping.aggregates.partial;
    return fallback;
  };
  const [{ textField, grouping }, sideReads] = await Promise.all([readText(), seriesReading]);
  const { series } = sideReads;
  // The series and history were read next to the lines: a failed lines read or an empty window keeps them.
  const seriesRead = toSeriesRead(sideReads);
  if ('status' in grouping) {
    return grouping.status === 'error' || grouping.status === 'empty'
      ? { ...grouping, ...toPartialSeriesRead(sideReads) }
      : grouping;
  }

  const { aggregates, state } = grouping;
  const partial = newest.partial || discoveryPartial || aggregates.partial || series.partial;
  // A projection with only null cells also has no populated columns. Use the count, not the names.
  if (aggregates.total === 0) {
    return {
      status: 'empty',
      ...(partial ? { partial: true as const } : {}),
      ...seriesRead,
    };
  }
  // A summary of a field the agent names is another read of the item, so it gets its own refs.
  const evidenceId =
    scope.origin.type === 'evidence' && field === undefined ? scope.origin.evidence_id : undefined;
  const refOf = (kind: 'pattern' | 'example', index: number) =>
    createEvidenceRowReference({
      evidence: evidenceId === undefined ? undefined : { id: evidenceId, kind },
      query: aggregates.query,
      index,
    });
  const patterns: LogPattern[] = aggregates.patterns.map((pattern, index) => ({
    ref: refOf('pattern', index + 1),
    ...pattern,
  }));
  const examples: LogExample[] = aggregates.examples.map((example, index) => ({
    ref: refOf('example', index + 1),
    ...example,
  }));
  const summary: LogSummary = {
    total: aggregates.total,
    ...(aggregates.reach === undefined
      ? {}
      : {
          failing: aggregates.reach.failing,
          reach_ref: aggregates.reach.ref,
          ...(scope.origin.type === 'source' && aggregates.reach.query !== aggregates.query
            ? { reach_query: aggregates.reach.query }
            : {}),
          ...(scope.reachPopulation && { reach_population: scope.reachPopulation }),
        }),
    ...(aggregates.withoutField !== undefined
      ? { lines_without_field: aggregates.withoutField }
      : {}),
    ...(aggregates.firstSeen !== undefined ? { first_seen: aggregates.firstSeen } : {}),
    ...(aggregates.lastSeen !== undefined ? { last_seen: aggregates.lastSeen } : {}),
    ...(state === 'no_text_field' || textField === undefined ? {} : { field: textField }),
    patterns_state: state,
    patterns,
    patterns_omitted: 0,
    ...(state === 'unavailable' ? { examples } : {}),
    columns: groupColumns(suggestions),
    columns_omitted: columnNames.length - suggestions.length,
    ...seriesRead,
    ...(scope.origin.type === 'source' ? { query: aggregates.query } : {}),
  };
  return {
    status: 'found',
    ...(partial ? { partial: true as const } : {}),
    ...fitSummaryToBudget(summary),
  };
};

type Grouping = { aggregates: Aggregates; state: PatternsState } | GroundingOutcome<LogSummary>;

const hasText = ({ patterns, examples }: Aggregates): boolean =>
  patterns.length > 0 || examples.length > 0;

/** Groups the first mapped field that holds text or fails to be read; undefined when none holds text. */
const readFirstWithText = async (
  textFields: string[],
  {
    onDiscardedPartial,
    ...params
  }: Omit<Parameters<typeof readAggregates>[0], 'textField' | 'fromMapping'> & {
    /** A read that found no text skipped a cluster, which may hold it. */
    onDiscardedPartial: () => void;
  }
): Promise<{ textField: string; grouping: Grouping } | undefined> => {
  for (const textField of textFields) {
    const grouping = await readAggregates({ ...params, textField, fromMapping: true });
    if ('status' in grouping || hasText(grouping.aggregates)) {
      return { textField, grouping };
    }
    if (grouping.aggregates.partial) onDiscardedPartial();
  }
  return undefined;
};

/**
 * Groups the text field's patterns; when grouping fails, three examples of it; when that fails
 * too, only the counts and the span. A name the agent chose that is not a column is refused.
 */
const readAggregates = async ({
  scope,
  textField,
  contextFields,
  explicitField,
  fromMapping = false,
  hasTimestamp,
  esClient,
  logger,
  abortSignal,
}: {
  scope: ResolvedScope;
  textField?: string;
  contextFields: string[];
  explicitField: boolean;
  /** The field was picked from the mapping, so no line is known to hold it. */
  fromMapping?: boolean;
  hasTimestamp: boolean;
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<Grouping> => {
  const totals = async (): Promise<Grouping> => {
    const run = await runGrounding({
      esClient,
      logger,
      toQuery: () => composePatterns(scope, { hasTimestamp }),
      label: 'summary totals',
      abortSignal,
    });
    return run.result === 'error'
      ? toError(run)
      : { aggregates: toAggregates(run), state: 'no_text_field' };
  };
  if (textField === undefined) return totals();

  const [grouped, counted] = await Promise.all([
    runGrounding({
      esClient,
      logger,
      toQuery: () => composePatterns(scope, { field: textField, hasTimestamp, contextFields }),
      label: 'summary patterns',
      abortSignal,
    }),
    runGrounding({
      esClient,
      logger,
      toQuery: () => composePatterns(scope, { hasTimestamp, countWithout: textField }),
      label: 'summary counts',
      abortSignal,
    }),
  ]);
  const toGrouping = (run: ReadRun, state: PatternsState): Grouping =>
    counted.result === 'error'
      ? toError(counted)
      : { aggregates: withExactCounts(toAggregates(run, contextFields), counted), state };
  if (grouped.result === 'read') return toGrouping(grouped, 'ok');
  if (explicitField && grouped.errorType === 'verification_exception') {
    const columns = await readColumnNames({ scope, esClient, logger, abortSignal });
    // A partial list may lack a skipped cluster's fields, so it cannot say a name is unknown.
    if (!('result' in columns) && !columns.partial && !columns.names.includes(textField)) {
      return toUnknownField(textField, columns.names);
    }
  }

  const examples = await runGrounding({
    esClient,
    logger,
    toQuery: () => composeExamples(scope, { field: textField, hasTimestamp, contextFields }),
    label: 'summary examples',
    abortSignal,
  });
  if (examples.result === 'read') return toGrouping(examples, 'unavailable');
  // A mapped column that cannot be read, such as one with conflicting types, holds no text here.
  if (fromMapping && examples.errorType === 'verification_exception') return totals();
  // Only a column the indicator's projection hid leaves the counts as the true answer. Any other
  // failure, an abort or a timeout included, is the read's failure, not a scope without text.
  if (!explicitField && grouped.errorType === 'verification_exception') {
    const columns = await readColumnNames({ scope, esClient, logger, abortSignal });
    if (!('result' in columns) && !columns.partial && !columns.names.includes(textField)) {
      return totals();
    }
  }
  return toError(examples);
};

interface SideReadParams {
  scope: ResolvedScope;
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
  historyAbortSignal?: AbortSignal;
}

interface SeriesReading {
  digest?: SeriesRead['series'];
  error?: string;
  partial: boolean;
}

/** The series and the history of an item, read together beside its lines. */
const readSeriesAndHistory = async (
  params: SideReadParams
): Promise<{ series: SeriesReading; history: HistoryRead['history'] }> => {
  const [series, history] = await Promise.all([
    readSeries(params),
    params.scope.history?.onDemand
      ? undefined
      : readHistory({ ...params, abortSignal: params.historyAbortSignal ?? params.abortSignal }),
  ]);
  return { series, history };
};

/**
 * The digest of the matches per whole hour before the change, from the hours the source had data.
 * It is never a guess: a read that fails, is partial or has no hour left says so with a reason,
 * and the lines and the series are kept. An item planned with a series but no history (an older
 * case, or a query too long to store) says so too; an item with neither says nothing.
 */
const readHistory = async ({
  scope,
  esClient,
  logger,
  abortSignal,
  historyAbortSignal,
}: SideReadParams): Promise<HistoryRead['history']> => {
  const { history } = scope;
  if (history === undefined) {
    return scope.origin.type === 'evidence' && scope.seriesQuery !== undefined
      ? { not_measured: true, reason: 'no_plan' }
      : undefined;
  }
  const [counts, dataStart] = await Promise.all(
    [
      { query: history.query, label: 'summary history' },
      { query: history.dataStartQuery, label: 'summary data start' },
    ].map(({ query, label }) =>
      runEsqlQuery({
        esClient,
        logger,
        toQuery: () => query,
        label,
        abortSignal,
      })
    )
  );
  const timedOut = [counts, dataStart].find(
    (run) => run.result === 'error' && run.reason === 'timeout'
  );
  if (historyAbortSignal?.aborted) {
    return { not_measured: true, reason: 'timed_out' };
  }
  if (timedOut?.result === 'error') {
    return { not_measured: true, reason: 'timed_out', message: timedOut.message };
  }
  // Whole or not at all: a failed or partial data start moves it later and hides real hours, and a
  // partial count lowers the normal, which would make an ordinary level read as a rise.
  if (dataStart.result === 'error' || dataStart.partial) {
    return {
      not_measured: true,
      reason: 'data_start_unavailable',
      ...(dataStart.result === 'error' ? { message: dataStart.message } : {}),
    };
  }
  // The read ends at the change's hour, so no line means the source began after it.
  if ((dataStart.table.values ?? []).length === 0) {
    return { not_measured: true, reason: 'not_enough_history' };
  }
  const [[first] = []] = dataStart.table.values ?? [];
  const dataStartMs = typeof first === 'string' ? Date.parse(first) : Number.NaN;
  if (!Number.isFinite(dataStartMs)) {
    return { not_measured: true, reason: 'data_start_unavailable' };
  }
  if (counts.result === 'error') {
    return { not_measured: true, reason: 'read_failed', message: counts.message };
  }
  if (counts.partial) {
    return {
      not_measured: true,
      reason: 'read_failed',
      message: 'a cluster or project was skipped',
    };
  }
  const digest = toHistoryDigest(counts.table, dataStartMs);
  return digest ? { digest } : { not_measured: true, reason: 'not_enough_history' };
};

/**
 * Reads only the requested whole days of an evidence item's planned history.
 */
export const readEvidenceHistory = async ({
  days,
  scope,
  ...params
}: SideReadParams & { days: number }): Promise<EvidenceHistoryOutcome> => {
  const queries =
    scope.history &&
    limitHistoryQueries({
      countsQuery: scope.history.query,
      dataStartQuery: scope.history.dataStartQuery,
      spanMs: days * DAY_MS,
      dataStartLeadMs: HOUR_MS,
    });
  const history =
    queries &&
    (await readHistory({
      ...params,
      scope: {
        ...scope,
        history: { query: queries.countsQuery, dataStartQuery: queries.dataStartQuery },
      },
    }));
  return history
    ? { status: 'found', history }
    : { status: 'not_readable', reason: 'the item has no readable history plan' };
};

/** The digest of a series item's own query; its failure is a note, since the lines were read. */
const readSeries = async ({
  scope,
  esClient,
  logger,
  abortSignal,
  historyAbortSignal,
}: SideReadParams): Promise<SeriesReading> => {
  const { seriesQuery, seriesSplitAt } = scope;
  if (seriesQuery === undefined) return { partial: false };
  const run = await runEsqlQuery({
    esClient,
    logger,
    // Not reprinted, so the filters run as the indicator wrote them.
    toQuery: () => seriesQuery,
    label: 'summary series',
    abortSignal,
  });
  if (run.result === 'error') return { error: run.message, partial: false };
  const result = toSeriesDigest(run.table, seriesSplitAt);
  if (!result) {
    return { error: 'the query returned no bucket and count columns', partial: run.partial };
  }
  const { unverifiedComparison, ...digest } = result;
  const { history } = scope;
  if (unverifiedComparison && digest.since_change && history?.onDemand && !run.partial) {
    const dataStart = await runEsqlQuery({
      esClient,
      logger,
      toQuery: () => history.dataStartQuery,
      label: 'series data start',
      abortSignal: historyAbortSignal ?? abortSignal,
    });
    if (dataStart.result === 'read' && !dataStart.partial) {
      const first = dataStart.table.values?.[0]?.[0];
      if (typeof first === 'string' && Date.parse(first) <= unverifiedComparison.start) {
        digest.since_change = { ...digest.since_change, ...unverifiedComparison.counts };
      }
    }
  }
  return { digest, partial: run.partial };
};

const toSeriesRead = ({
  series: { digest, error },
  history,
}: Awaited<ReturnType<typeof readSeriesAndHistory>>): SeriesRead => ({
  ...(digest ? { series: digest } : {}),
  ...(error ? { series_error: error } : {}),
  ...(history ? { history } : {}),
});

/**
 * The same read for a result that carries no summary: a series that skipped a cluster or project
 * says so, so its digest is not read as a measured zero.
 */
const toPartialSeriesRead = (reads: Awaited<ReturnType<typeof readSeriesAndHistory>>) => ({
  ...toSeriesRead(reads),
  ...(reads.series.partial ? { partial: true as const } : {}),
});
