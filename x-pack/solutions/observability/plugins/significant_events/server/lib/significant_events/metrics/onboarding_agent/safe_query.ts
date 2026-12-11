/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { buildMetricsSourceQuery } from '../identify_metrics_entities';
import { QUERY_ROW_LIMIT } from './run_budget';

const MAX_WINDOW_HOURS = 7 * 24;
const UNIT_HOURS: Readonly<Record<string, number>> = {
  minute: 1 / 60,
  minutes: 1 / 60,
  hour: 1,
  hours: 1,
  day: 24,
  days: 24,
};
const TIME_BOUND = /@timestamp\s*>=?\s*NOW\(\)\s*-\s*(\d+)\s*(minutes?|hours?|days?)\b/i;

export class UnsafeQueryError extends Error {}

const commandTexts = (query: string): Array<{ name: string; text: string }> => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) {
    throw new UnsafeQueryError(
      `Invalid ES|QL: ${errors
        .slice(0, 3)
        .map(({ message }) => message)
        .join(
          '; '
        )}. Quote field names that have a segment starting with a digit in backticks, as the catalogue's esql_name shows.`
    );
  }
  return root.commands.map((command) => ({
    name: command.name.toLowerCase(),
    text: query.slice(command.location.min, command.location.max + 1),
  }));
};

/**
 * Checks the commands an agent wrote after the source's FROM and returns the full query.
 * Rules: a bounded `WHERE @timestamp > NOW() - N unit` first (7 days at most), a STATS, and a
 * final LIMIT within the row cap (appended when missing).
 */
export const buildSafeQuery = (
  sourceEsql: string,
  pipeline: string,
  {
    maxWindowHours = MAX_WINDOW_HOURS,
    timeSeries = false,
  }: { maxWindowHours?: number; timeSeries?: boolean } = {}
): string => {
  const trimmed = pipeline.trim().replace(/^\|\s*/, '');
  const commands = commandTexts(`FROM placeholder | ${trimmed}`).slice(1);
  if (commands.length === 0) {
    throw new UnsafeQueryError('The pipeline is empty.');
  }
  const [first] = commands;
  const bound = first.name === 'where' ? TIME_BOUND.exec(first.text) : null;
  if (!bound) {
    throw new UnsafeQueryError(
      'The first command must be WHERE @timestamp > NOW() - <N> <minutes|hours|days>.'
    );
  }
  const windowHours = Number(bound[1]) * (UNIT_HOURS[bound[2].toLowerCase()] ?? Infinity);
  if (windowHours > maxWindowHours) {
    throw new UnsafeQueryError(
      maxWindowHours < 24
        ? `The time window can be ${maxWindowHours * 60} minutes at most.`
        : `The time window can be ${maxWindowHours / 24} days at most.`
    );
  }
  if (!commands.some(({ name }) => name === 'stats')) {
    throw new UnsafeQueryError('The pipeline must aggregate with STATS before returning rows.');
  }
  const last = commands[commands.length - 1];
  if (last.name !== 'limit') {
    commands.push({ name: 'limit', text: `LIMIT ${QUERY_ROW_LIMIT}` });
  } else if (!(Number(/limit\s+(\d+)/i.exec(last.text)?.[1]) <= QUERY_ROW_LIMIT)) {
    throw new UnsafeQueryError(`LIMIT can be ${QUERY_ROW_LIMIT} at most.`);
  }
  return `${sourceQuery(sourceEsql, timeSeries)}\n| ${commands.map(({ text }) => text).join('\n| ')}`;
};

/** The index patterns when the source is a single FROM, otherwise null. */
const plainSourcePatterns = (sourceEsql: string): string[] | null => {
  const { root, errors } = Parser.parse(sourceEsql);
  if (errors.length > 0 || root.commands.length !== 1 || root.commands[0].name !== 'from') {
    return null;
  }
  const patterns = getSourceIndexPatterns(sourceEsql);
  return patterns.length > 0 ? patterns : null;
};

// TS reads counters per series (RATE, INCREASE); it needs the source's indices, not its query.
const sourceQuery = (sourceEsql: string, timeSeries: boolean): string => {
  if (!timeSeries) {
    return buildMetricsSourceQuery(sourceEsql);
  }
  const patterns = plainSourcePatterns(sourceEsql);
  if (!patterns) {
    throw new UnsafeQueryError(
      'This source cannot be read as time series: its query does more than FROM.'
    );
  }
  return `SET unmapped_fields = "NULLIFY"; TS ${patterns.join(', ')}`;
};

/** The source with each document's series id (`_tsid`), or null when the source is not a plain FROM. */
export const buildTsidSourceQuery = (sourceEsql: string): string | null => {
  const patterns = plainSourcePatterns(sourceEsql);
  return patterns
    ? `SET unmapped_fields = "NULLIFY"; FROM ${patterns.join(', ')} METADATA _tsid`
    : null;
};

const TIME_RANGE = /@timestamp\s*(>=?|<=?|==)|NOW\(\)/i;

/**
 * Checks a proposal's check query, written without a time range, and returns it twice: as the
 * check (source plus pipeline, for an engine that adds its own window) and as a runnable copy
 * bounded by the proposal's window for validation.
 */
export const buildCheckQueries = (
  sourceEsql: string,
  pipeline: string,
  windowMinutes: number,
  { timeSeries = false }: { timeSeries?: boolean } = {}
): { check: string; runnable: string } => {
  const trimmed = pipeline.trim().replace(/^\|\s*/, '');
  const commands = commandTexts(`FROM placeholder | ${trimmed}`).slice(1);
  if (commands.some(({ text }) => TIME_RANGE.test(text))) {
    throw new UnsafeQueryError(
      'Leave the time range out of the check query; the engine adds its own window. Put the window in window_minutes.'
    );
  }
  if (!commands.some(({ name }) => name === 'stats')) {
    throw new UnsafeQueryError('The check query must aggregate with STATS.');
  }
  const body = commands.map(({ text }) => text).join('\n| ');
  return {
    check: `${sourceQuery(sourceEsql, timeSeries)}\n| ${body}`,
    runnable: buildSafeQuery(
      sourceEsql,
      `WHERE @timestamp > NOW() - ${windowMinutes} minutes\n| ${body}`,
      { maxWindowHours: 1, timeSeries }
    ),
  };
};

/** Returns the field name as ES|QL accepts it, in backticks when a segment starts with a digit. */
export const toEsqlFieldName = (name: string): string =>
  name.split('.').some((segment) => /^\d/.test(segment)) ? `\`${name}\`` : name;

/** Returns the index patterns of the source's FROM command. */
export const getSourceIndexPatterns = (sourceEsql: string): string[] => {
  const { root } = Parser.parse(sourceEsql);
  const [from] = root.commands;
  if (!from) {
    return [];
  }
  return from.args.flatMap((arg) =>
    !Array.isArray(arg) && arg.type === 'source' ? [String(arg.name)] : []
  );
};
