/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Cell,
  ChartColumn,
  Loss,
  PortableFormat,
  XyChartNode,
} from '@elastic/isomer-primitives-charts/schema';
import type { EvidenceChart } from '@kbn/agentic-investigations-impact';

type EvidenceUnit = NonNullable<EvidenceChart['y_axis']['unit']>;
type Annotation = Extract<XyChartNode['layers'][number], { kind: 'annotations' }>['events'][number];

const Y_FORMATS: Record<EvidenceUnit, PortableFormat> = {
  number: { kind: 'number' },
  percent: { kind: 'percent', fractional: false, maximumFractionDigits: 2 },
  bytes: { kind: 'bytes' },
  ms: { kind: 'duration', input: 'milliseconds', unitDisplay: 'short' },
  s: { kind: 'duration', input: 'seconds', unitDisplay: 'short' },
};

// Matches `timeTagsToText`, which the rest of the message's times go through.
const TIME_FORMAT: PortableFormat = {
  kind: 'date',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
  timeZoneName: 'short',
};

const ISO_DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?(Z|[+-]\d{2}:\d{2})?$/i;

/** Epoch milliseconds for an ISO 8601 date or date-time, read as UTC when it states no offset. */
const toTime = (value: string): number | undefined => {
  const match = ISO_DATE_TIME.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const [, date, time = '00:00', offset = 'Z'] = match;
  const parsed = Date.parse(`${date}T${time}${offset.toUpperCase()}`);
  return Number.isFinite(parsed) ? parsed : undefined;
};

// Borealis `accent`, the investigation flyout's annotation color; Isomer has no accent token.
const ANNOTATION_COLOR = { light: '#BC1E70', dark: '#EE72A6' };
// The flyout fills a range with the accent at 10% opacity.
const RANGE_COLOR = { light: '#BC1E701A', dark: '#EE72A61A' };

const timeAnnotations = (
  annotations: EvidenceChart['annotations'] = []
): { events: Annotation[]; dropped: number; openRanges: number } => {
  let openRanges = 0;
  const events = annotations.flatMap(({ x, x_end: xEnd, label }): Annotation[] => {
    const at = toTime(x);
    if (at === undefined) {
      return [];
    }
    const end = xEnd ? toTime(xEnd) : undefined;
    if (end === undefined) {
      if (xEnd) {
        openRanges++;
      }
      return [{ kind: 'point', at, label, icon: 'circle', color: ANNOTATION_COLOR }];
    }
    return [
      {
        kind: 'range',
        from: Math.min(at, end),
        to: Math.max(at, end),
        label,
        color: RANGE_COLOR,
      },
    ];
  });
  return { events, dropped: annotations.length - events.length, openRanges };
};

/**
 * An evidence chart as an `xyChart` node: one row per x value, one column per series, a missing
 * point as `null`. A `time` axis leaves out points not at ISO 8601 times, and is drawn as categories
 * when no point is at one.
 */
export const evidenceChartToXyChart = (chart: EvidenceChart): XyChartNode => {
  const { type, title, x_axis: xAxis, y_axis: yAxis, stacked, series, annotations = [] } = chart;
  const losses: Loss[] = [];

  const times =
    xAxis.type === 'time' ? series.flatMap(({ points }) => points.map(({ x }) => toTime(x))) : [];
  const temporal =
    xAxis.type === 'time' && (times.length === 0 || times.some((time) => time !== undefined));
  if (xAxis.type === 'time' && !temporal) {
    losses.push({
      path: 'x_axis.type',
      kind: 'approximated',
      note: 'No x value is an ISO 8601 time, so the x axis is drawn as categories.',
    });
  }

  const untimed = temporal ? times.filter((time) => time === undefined).length : 0;
  if (untimed > 0) {
    losses.push({
      path: 'series',
      kind: 'dropped',
      note: `${untimed} point(s) are not at ISO 8601 times.`,
    });
  }

  const byKey = new Map<string | number, Cell[]>();
  let duplicates = 0;
  series.forEach(({ points }, index) => {
    for (const { x, y } of points) {
      const key = temporal ? toTime(x) : x;
      if (key === undefined) {
        continue;
      }
      const row = byKey.get(key) ?? [key, ...series.map((): Cell => null)];
      if (row[index + 1] !== null) {
        duplicates++;
      }
      row[index + 1] = y;
      byKey.set(key, row);
    }
  });
  if (duplicates > 0) {
    losses.push({
      path: 'series',
      kind: 'dropped',
      note: `${duplicates} point(s) repeat an x value in their series; the last one is kept.`,
    });
  }
  const rows = [...byKey.values()];
  if (temporal) {
    rows.sort(([a], [b]) => Number(a) - Number(b));
  }

  const { events, dropped, openRanges } = temporal
    ? timeAnnotations(annotations)
    : { events: [], dropped: annotations.length, openRanges: 0 };
  if (dropped > 0) {
    losses.push({
      path: 'annotations',
      kind: 'dropped',
      note: temporal
        ? `${dropped} annotation(s) are not at ISO 8601 times.`
        : 'Annotations mark times, and the x axis is not a time axis.',
    });
  }

  if (openRanges > 0) {
    losses.push({
      path: 'annotations',
      kind: 'approximated',
      note: `${openRanges} range(s) do not end at an ISO 8601 time, so each is marked at its start.`,
    });
  }

  const xColumn: ChartColumn = {
    id: 'x',
    label: xAxis.label || (xAxis.type === 'time' ? 'Time' : 'Category'),
    type: temporal ? 'date' : 'string',
    role: 'dimension',
    ...(temporal && { format: TIME_FORMAT }),
  };
  const format = yAxis.unit ? Y_FORMATS[yAxis.unit] : undefined;
  const yColumns = series.map(({ name }, index): ChartColumn => ({
    id: `series${index}`,
    label: name || `Series ${index + 1}`,
    type: 'number',
    role: 'metric',
    ...(format && { format }),
  }));

  return {
    type: 'xyChart',
    title,
    data: { columns: [xColumn, ...yColumns], rows },
    layers: [
      {
        kind: 'data',
        mark: type,
        ...(stacked && type === 'bar' && { stack: 'stacked' as const }),
        x: xColumn.id,
        y: yColumns.map(({ id }) => ({ column: id })),
      },
      ...(events.length > 0 ? [{ kind: 'annotations' as const, events }] : []),
    ],
    axes: {
      x: { scale: temporal ? 'temporal' : 'ordinal', ...(xAxis.label && { title: xAxis.label }) },
      ...(yAxis.label && { y: { title: yAxis.label } }),
    },
    legend: { position: 'bottom' },
    slack: { thin: true, annotations: 'below', summary: 'none' },
    ...(losses.length > 0 && { losses }),
  };
};
