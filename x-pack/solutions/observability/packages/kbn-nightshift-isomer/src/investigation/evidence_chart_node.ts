/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// `losses` describe, for developers, what a chart leaves out or changes. They stay on the node: no
// surface shows them to a person using Kibana or Slack.

import moment from 'moment';
import type {
  Cell,
  ChartColumn,
  Loss,
  PortableFormat,
  XyChartNode,
} from '@elastic/isomer-primitives-charts/schema';
import type {
  EvidenceChart,
  EvidenceChartAnnotation,
  EvidenceChartSeries,
} from '@kbn/agentic-investigations-impact';
import { i18n } from '@kbn/i18n';
import { euiDarkVars, euiLightVars } from '@kbn/ui-theme';

type EvidenceUnit = NonNullable<EvidenceChart['y_axis']['unit']>;
type AnnotationEvent = Extract<
  XyChartNode['layers'][number],
  { kind: 'annotations' }
>['events'][number];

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

// The investigation flyout's annotation colors: the accent, and the accent at 10% opacity for a range.
const POINT_COLOR = { light: euiLightVars.euiColorAccent, dark: euiDarkVars.euiColorAccent };
const RANGE_COLOR = { light: `${POINT_COLOR.light}1A`, dark: `${POINT_COLOR.dark}1A` };

/** Epoch milliseconds for an ISO 8601 date or date-time, read as UTC when it states no offset. */
export const toTime = (value: string): number | undefined => {
  const time = moment.utc(value.trim(), moment.ISO_8601, true);
  return time.isValid() ? time.valueOf() : undefined;
};

const lossOf = (count: number, loss: Loss): Loss[] =>
  count > 0 ? [{ ...loss, note: `${count} ${loss.note}` }] : [];

/** Whether to draw a time axis: the chart asks for one, and not every x value is unreadable. */
export const hasTimeAxis = ({ x_axis: { type }, series }: EvidenceChart): boolean => {
  const points = series.flatMap((each) => each.points);
  return (
    type === 'time' && (points.length === 0 || points.some(({ x }) => toTime(x) !== undefined))
  );
};

/** One row per x value: the x value, then each series' y value, or `null` where it has no point. */
const toRows = (
  series: readonly EvidenceChartSeries[],
  isTimeAxis: boolean
): { rows: Cell[][]; losses: Loss[] } => {
  const rowsByX = new Map<string | number, Cell[]>();
  let untimed = 0;
  let repeated = 0;
  series.forEach(({ points }, seriesIndex) => {
    const column = seriesIndex + 1;
    for (const { x, y } of points) {
      const key = isTimeAxis ? toTime(x) : x;
      if (key === undefined) {
        untimed++;
        continue;
      }
      const row = rowsByX.get(key) ?? [key, ...series.map((): Cell => null)];
      if (row[column] !== null) {
        repeated++;
      }
      row[column] = y;
      rowsByX.set(key, row);
    }
  });

  const rows = [...rowsByX.values()];
  return {
    rows: isTimeAxis ? rows.sort(([a], [b]) => Number(a) - Number(b)) : rows,
    losses: [
      ...lossOf(untimed, {
        path: 'series',
        kind: 'dropped',
        note: 'point(s) are not at ISO 8601 times.',
      }),
      ...lossOf(repeated, {
        path: 'series',
        kind: 'dropped',
        note: 'point(s) repeat an x value in their series; the last one is kept.',
      }),
    ],
  };
};

/** A range, or a point when there is no readable end; `undefined` when it does not start at a time. */
const toEvent = ({
  x,
  x_end: xEnd,
  label,
}: EvidenceChartAnnotation): AnnotationEvent | undefined => {
  const start = toTime(x);
  const end = xEnd ? toTime(xEnd) : undefined;
  if (start === undefined) {
    return undefined;
  }
  if (end === undefined) {
    return { kind: 'point', at: start, label, icon: 'circle', color: POINT_COLOR };
  }
  return {
    kind: 'range',
    from: Math.min(start, end),
    to: Math.max(start, end),
    label,
    color: RANGE_COLOR,
  };
};

/** Annotations mark times, so only a time axis has them. */
const toEvents = (
  annotations: readonly EvidenceChartAnnotation[],
  isTimeAxis: boolean
): { events: AnnotationEvent[]; losses: Loss[] } => {
  if (!isTimeAxis) {
    return {
      events: [],
      losses: lossOf(annotations.length, {
        path: 'annotations',
        kind: 'dropped',
        note: 'annotation(s) mark times, and the x axis is not a time axis.',
      }),
    };
  }
  const events = annotations.flatMap((annotation) => toEvent(annotation) ?? []);
  const openRanges = annotations.filter(
    ({ x, x_end: xEnd }) => xEnd && toTime(x) !== undefined && toTime(xEnd) === undefined
  );
  return {
    events,
    losses: [
      ...lossOf(annotations.length - events.length, {
        path: 'annotations',
        kind: 'dropped',
        note: 'annotation(s) are not at ISO 8601 times.',
      }),
      ...lossOf(openRanges.length, {
        path: 'annotations',
        kind: 'approximated',
        note: 'range(s) do not end at an ISO 8601 time, so each is marked at its start.',
      }),
    ],
  };
};

const timeLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.chart.timeLabel', {
    defaultMessage: 'Time',
  });

const categoryLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.chart.categoryLabel', {
    defaultMessage: 'Category',
  });

const seriesLabel = (position: number): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.chart.seriesLabel', {
    defaultMessage: 'Series {position}',
    values: { position },
  });

const toXColumn = (
  { x_axis: { type, label } }: EvidenceChart,
  isTimeAxis: boolean
): ChartColumn => ({
  id: 'x',
  label: label || (type === 'time' ? timeLabel() : categoryLabel()),
  role: 'dimension',
  ...(isTimeAxis ? { type: 'date', format: TIME_FORMAT } : { type: 'string' }),
});

const toYColumns = ({ y_axis: { unit }, series }: EvidenceChart): ChartColumn[] =>
  series.map(({ name }, index) => ({
    id: `series${index}`,
    label: name || seriesLabel(index + 1),
    type: 'number',
    role: 'metric',
    ...(unit && { format: Y_FORMATS[unit] }),
  }));

/**
 * An evidence chart as an `xyChart` node. A time axis leaves out points that are not at ISO 8601
 * times; when no point is at one, the x values are drawn as categories instead.
 */
export const evidenceChartToXyChart = (chart: EvidenceChart): XyChartNode => {
  const { type, title, x_axis: xAxis, y_axis: yAxis, stacked, series, annotations = [] } = chart;
  const isTimeAxis = hasTimeAxis(chart);
  const { rows, losses: rowLosses } = toRows(series, isTimeAxis);
  const { events, losses: eventLosses } = toEvents(annotations, isTimeAxis);
  const xColumn = toXColumn(chart, isTimeAxis);
  const yColumns = toYColumns(chart);

  const axisLosses: Loss[] =
    xAxis.type === 'time' && !isTimeAxis
      ? [
          {
            path: 'x_axis.type',
            kind: 'approximated',
            note: 'No x value is an ISO 8601 time, so the x axis is drawn as categories.',
          },
        ]
      : [];
  const losses = [...axisLosses, ...rowLosses, ...eventLosses];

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
      x: { scale: isTimeAxis ? 'temporal' : 'ordinal', ...(xAxis.label && { title: xAxis.label }) },
      ...(yAxis.label && { y: { title: yAxis.label } }),
    },
    legend: { position: 'bottom' },
    slack: { thin: true, annotations: 'below', summary: 'none' },
    ...(losses.length > 0 && { losses }),
  };
};
