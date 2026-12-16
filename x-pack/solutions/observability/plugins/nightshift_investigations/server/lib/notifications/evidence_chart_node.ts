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
import type { EvidenceChart } from '@kbn/agentic-investigations-plugin/common';
import { i18n } from '@kbn/i18n';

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

/** Read as UTC when the value states no offset. */
const toTime = (value: string): number | undefined => {
  const match = ISO_DATE_TIME.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const [, date, time = '00:00', offset = 'Z'] = match;
  const parsed = Date.parse(`${date}T${time}${offset.toUpperCase()}`);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const timeAnnotations = (
  annotations: EvidenceChart['annotations'] = []
): { events: Annotation[]; dropped: number } => {
  const events = annotations.flatMap(({ x, x_end: xEnd, label }): Annotation[] => {
    const at = toTime(x);
    if (at === undefined) {
      return [];
    }
    if (xEnd === undefined) {
      return [{ kind: 'point', at, label, text: label }];
    }
    const end = toTime(xEnd);
    return end === undefined
      ? []
      : [{ kind: 'range', from: Math.min(at, end), to: Math.max(at, end), label }];
  });
  return { events, dropped: annotations.length - events.length };
};

/** A `time` axis whose values aren't all ISO 8601 times is drawn as categories. */
export const evidenceChartToXyChart = (chart: EvidenceChart): XyChartNode => {
  const { type, title, x_axis: xAxis, y_axis: yAxis, stacked, series, annotations = [] } = chart;
  const losses: Loss[] = [];

  const times = new Map<string, number | undefined>(
    xAxis.type === 'time'
      ? series.flatMap(({ points }) =>
          points.map(({ x }): [string, number | undefined] => [x, toTime(x)])
        )
      : []
  );
  const temporal =
    xAxis.type === 'time' && [...times.values()].every((time) => time !== undefined);
  if (xAxis.type === 'time' && !temporal) {
    losses.push({
      path: 'x_axis.type',
      kind: 'approximated',
      note: 'Not every x value is an ISO 8601 time, so the x axis is drawn as categories.',
    });
  }

  const keyOf = (x: string): string | number => (temporal ? (times.get(x) ?? x) : x);
  const byKey = new Map<string | number, Cell[]>();
  let duplicates = 0;
  series.forEach(({ points }, index) => {
    for (const { x, y } of points) {
      const key = keyOf(x);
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

  const { events, dropped } = temporal
    ? timeAnnotations(annotations)
    : { events: [], dropped: annotations.length };
  if (dropped > 0) {
    losses.push({
      path: 'annotations',
      kind: 'dropped',
      note: temporal
        ? `${dropped} annotation(s) are not at ISO 8601 times.`
        : 'Annotations mark times, and the x axis is not a time axis.',
    });
  }

  const xColumn: ChartColumn = {
    id: 'x',
    label:
      xAxis.label ||
      (xAxis.type === 'time'
        ? i18n.translate('xpack.nightshiftInvestigations.notifications.chart.timeLabel', {
            defaultMessage: 'Time',
          })
        : i18n.translate('xpack.nightshiftInvestigations.notifications.chart.categoryLabel', {
            defaultMessage: 'Category',
          })),
    type: temporal ? 'date' : 'string',
    role: 'dimension',
    ...(temporal && { format: TIME_FORMAT }),
  };
  const format = yAxis.unit ? Y_FORMATS[yAxis.unit] : undefined;
  const yColumns = series.map(({ name }, index): ChartColumn => ({
    id: `series${index}`,
    label:
      name ||
      i18n.translate('xpack.nightshiftInvestigations.notifications.chart.seriesLabel', {
        defaultMessage: 'Series {number}',
        values: { number: index + 1 },
      }),
    type: 'number',
    role: 'metric',
    ...(format && { format }),
  }));

  return {
    type: 'xyChart',
    title,
    // Slack draws at most 20 points, and the annotation sentences go under the chart.
    slack: { thin: true, annotations: 'below' },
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
    ...(losses.length > 0 && { losses }),
  };
};
