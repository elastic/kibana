/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import chroma from 'chroma-js';
import type { InvestigationSeverity } from '@kbn/agentic-investigations-plugin/common';
import type { InvestigationsHistogram } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';

/** The chart's rows, top to bottom. */
export const HEATMAP_SEVERITIES = [
  'critical',
  'high',
  'medium',
  'low',
] as const satisfies readonly InvestigationSeverity[];

/**
 * How far along the ramp a count of one sits when the maximum is large, so the smallest non-zero
 * cell still reads as different from an empty one.
 */
export const MIN_INTENSITY = 0.15;

const HOUR_MS = 60 * 60 * 1000;
/** Ranges up to this long label their ticks with the time of day, longer ones with the date. */
const TIME_OF_DAY_TICKS_MAX_SPAN_MS = 48 * HOUR_MS;
const DEFAULT_MAX_TICKS = 6;

/**
 * Where a count sits on the chart's one scale, from 0 (none) to 1 (`max`). Every row shares the
 * scale, so the same count has the same intensity whatever its severity.
 */
export const getCellIntensity = (count: number, max: number): number => {
  if (count <= 0 || max <= 0) {
    return 0;
  }
  const share = Math.min(count, max) / max;
  return MIN_INTENSITY + (1 - MIN_INTENSITY) * share;
};

export interface CellColorInput {
  count: number;
  /** The highest count in any cell of the chart. */
  max: number;
  /** The severity's full-intensity color. */
  severityColor: string;
  /** The page background, which the ramp starts from so it works in light and dark mode. */
  backgroundColor: string;
  /** The neutral color of a cell that counted nothing. */
  emptyColor: string;
}

/** A cell's fill: the background blended towards the severity's color by the cell's intensity. */
export const getCellColor = ({
  count,
  max,
  severityColor,
  backgroundColor,
  emptyColor,
}: CellColorInput): string => {
  const intensity = getCellIntensity(count, max);
  if (intensity === 0) {
    return emptyColor;
  }
  return chroma.mix(backgroundColor, severityColor, intensity, 'lab').hex();
};

/** The legend's swatches, from "less" to "more": evenly spaced steps of the same ramp. */
export const getLegendColors = (
  backgroundColor: string,
  fullColor: string,
  steps: number = 4
): string[] =>
  Array.from({ length: steps }, (_, index) =>
    getCellColor({
      count: index + 1,
      max: steps,
      severityColor: fullColor,
      backgroundColor,
      emptyColor: backgroundColor,
    })
  );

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

/** A bucket's time span, as in "Dec 10, 01:44 – Dec 10, 04:32". */
export const formatBucketRange = (
  from: string,
  to: string,
  options: TimeFormatOptions = {}
): string => `${format(from, DATE_AND_TIME, options)} – ${format(to, DATE_AND_TIME, options)}`;

export interface AxisTick {
  /** Index of the bucket the tick sits under. */
  index: number;
  label: string;
}

/**
 * Evenly spaced ticks under the chart, each labelled with its bucket's start: the time of day for
 * ranges of up to two days, the date for longer ones.
 */
export const getAxisTicks = (
  buckets: InvestigationsHistogram['buckets'],
  options: TimeFormatOptions = {},
  maxTicks: number = DEFAULT_MAX_TICKS
): AxisTick[] => {
  if (buckets.length === 0) {
    return [];
  }
  const span =
    new Date(buckets[buckets.length - 1].to).getTime() - new Date(buckets[0].from).getTime();
  const labelFormat = span <= TIME_OF_DAY_TICKS_MAX_SPAN_MS ? TIME_OF_DAY : DAY;
  const step = Math.max(1, Math.ceil(buckets.length / maxTicks));

  return buckets.flatMap((bucket, index) =>
    index % step === 0 ? [{ index, label: format(bucket.from, labelFormat, options) }] : []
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
