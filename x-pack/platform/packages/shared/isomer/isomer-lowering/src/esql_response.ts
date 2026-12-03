/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ValueFormatter } from './kibana/model/formatter';

export interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: unknown[][];
}

/** What Kibana sends beside an ES|QL query: the dashboard's DSL `filter`, and named `params` for `?variables`. */
export interface EsqlRequestOptions {
  filter?: Record<string, unknown>;
  params?: Array<Record<string, unknown>>;
  /** The IANA zone `BUCKET` and `DATE_TRUNC` round in, sent as the request's `time_zone`. */
  timeZone?: string;
}

export type ExecuteEsql = (esql: string, options?: EsqlRequestOptions) => Promise<EsqlResponse>;

const DATE_TYPES = new Set(['date', 'date_nanos']);

const utcInstant = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(utcInstant);
  }
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
};

/**
 * Runs every query in `timeZone`, with its dates back in UTC: ES|QL prints them at the zone's offset, and the
 * lowering keys buckets by the string.
 */
export const inTimeZone =
  (execute: ExecuteEsql, timeZone: string): ExecuteEsql =>
  async (esql, options) => {
    const response = await execute(esql, { ...options, timeZone });
    const dates = response.columns.flatMap(({ type }, index) =>
      DATE_TYPES.has(type) ? [index] : []
    );
    return dates.length === 0
      ? response
      : {
          ...response,
          values: response.values.map((row) =>
            row.map((cell, index) => (dates.includes(index) ? utcInstant(cell) : cell))
          ),
        };
  };

/** `POST /<index>/_search`, resolving to the raw response. */
export type ExecuteSearch = (index: string, body: Record<string, unknown>) => Promise<unknown>;

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

const formatBytes = (value: number, precision: number): string => {
  let scaled = value;
  let unit = 0;
  while (Math.abs(scaled) >= 1024 && unit < BYTE_UNITS.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${scaled.toFixed(unit === 0 ? 0 : precision)} ${BYTE_UNITS[unit]}`;
};

const formatNumber = (
  value: number,
  precision: number | undefined,
  compact: boolean | undefined,
  optionalDecimals?: boolean
): string =>
  new Intl.NumberFormat('en-US', {
    ...(compact ? { notation: 'compact' as const } : {}),
    maximumFractionDigits: precision ?? 2,
    ...(precision === undefined || optionalDecimals ? {} : { minimumFractionDigits: precision }),
  }).format(value);

/** A number as the panel's Lens format shows it; `undefined` format leaves it a number. */
export const formatValue = (value: number, format: ValueFormatter | undefined): string | number => {
  if (!format) {
    return Math.round(value * 100) / 100;
  }
  const { kind, precision, prefix = '', unit, template, compact, optionalDecimals } = format;
  const text =
    kind === 'bytes'
      ? formatBytes(value, precision ?? 1)
      : kind === 'percent'
      ? `${formatNumber(value * 100, precision ?? 1, compact, optionalDecimals)}%`
      : formatNumber(value, precision, compact, optionalDecimals);
  const withUnit = `${prefix}${text}${unit ? ` ${unit}` : ''}`;
  return kind === 'custom' && template ? template.replace('{value}', withUnit) : withUnit;
};

/** A cell as Lens would show it: formatted when the column has a format, other numbers rounded to two places. */
export const tableCell = (
  value: unknown,
  format: ValueFormatter | undefined,
  type?: string,
  timeZone?: string
): string | number => {
  if (value === null || value === undefined) {
    return '';
  }
  if (type === 'date' && typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return formatDate(value, timeZone);
  }
  return typeof value === 'number' ? formatValue(value, format) : String(value);
};

/** A time as Kibana's default `dateFormat` prints it in `timeZone`: `Oct 14, 2026 @ 02:47:10`, the time dropped at midnight. */
export const formatDate = (iso: string, timeZone = 'UTC'): string => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone,
    })
      .formatToParts(new Date(iso))
      .map(({ type, value }) => [type, value])
  );
  const day = `${parts.month} ${parts.day}, ${parts.year}`;
  const time = [parts.hour, parts.minute, parts.second];
  return time.every((part) => part === '00') ? day : `${day} @ ${time.join(':')}`;
};

/** A column of an ES|QL response by name; throws naming the columns it has. */
export const columnIndex = (response: EsqlResponse, name: string): number => {
  const index = response.columns.findIndex((column) => column.name === name);
  if (index < 0) {
    throw new Error(
      `column ${name} is not in the response (${response.columns.map((c) => c.name).join(', ')})`
    );
  }
  return index;
};
