/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSeverity } from '@kbn/agentic-investigations-plugin/common';
import type { InvestigationsHistogram } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';

/** The chart's rows, top to bottom. */
export const HEATMAP_SEVERITIES = [
  'critical',
  'high',
  'medium',
  'low',
] as const satisfies readonly InvestigationSeverity[];

/** Each row's palette has this many shades, from "less" to "more". */
export const HEATMAP_STEPS = 4;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Ranges up to this long label the axis with times of day. */
const TIME_OF_DAY_MAX_SPAN_MS = 2 * DAY_MS;
/** Ranges up to this long label it with dates, longer ones with months. */
const DAY_MAX_SPAN_MS = 60 * DAY_MS;
const AXIS_LABEL_COUNT = 5;

/**
 * The shade a cell takes, 0 (lightest) to `steps - 1`, or -1 for an empty cell. Every row shares
 * the chart's maximum, so the same count has the same shade whatever its severity.
 */
export const getCellStep = (count: number, max: number, steps: number = HEATMAP_STEPS): number => {
  if (count <= 0 || max <= 0) {
    return -1;
  }
  const share = Math.min(count, max) / max;
  return Math.min(steps - 1, Math.max(0, Math.ceil(share * steps) - 1));
};

export interface TimeFormatOptions {
  /** Kibana's `dateFormat:tz`, or undefined for the browser's. */
  timeZone?: string;
  locale?: string;
}

const format = (
  value: string | number,
  options: Intl.DateTimeFormatOptions,
  { timeZone, locale }: TimeFormatOptions
): string => new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(new Date(value));

const DATE_AND_TIME: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
};
const TIME_OF_DAY: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
};
const DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
const MONTH: Intl.DateTimeFormatOptions = { month: 'short', year: 'numeric' };

/** A bucket's time span, as in "Dec 10, 01:44 – Dec 10, 04:32". */
export const formatBucketRange = (
  from: string,
  to: string,
  options: TimeFormatOptions = {}
): string => `${format(from, DATE_AND_TIME, options)} – ${format(to, DATE_AND_TIME, options)}`;

/**
 * The labels under the chart: `count` times evenly spaced from the range's start to its end, so the
 * first sits under the first column and the last under the last. Times of day for ranges of up to
 * two days, dates up to 60 days, then months.
 */
export const getAxisLabels = (
  from: string,
  to: string,
  options: TimeFormatOptions = {},
  count: number = AXIS_LABEL_COUNT
): string[] => {
  const start = new Date(from).getTime();
  const span = new Date(to).getTime() - start;
  const labelFormat =
    span <= TIME_OF_DAY_MAX_SPAN_MS ? TIME_OF_DAY : span <= DAY_MAX_SPAN_MS ? DAY : MONTH;
  return Array.from({ length: count }, (_, index) =>
    format(start + (span * index) / Math.max(count - 1, 1), labelFormat, options)
  );
};

/** Investigations per severity over the whole chart, for its text summary. */
export const getSeverityTotals = (
  buckets: InvestigationsHistogram['buckets']
): Record<InvestigationSeverity, number> =>
  buckets.reduce(
    (totals, { counts }) => ({
      critical: totals.critical + counts.critical,
      high: totals.high + counts.high,
      medium: totals.medium + counts.medium,
      low: totals.low + counts.low,
    }),
    { critical: 0, high: 0, medium: 0, low: 0 }
  );
