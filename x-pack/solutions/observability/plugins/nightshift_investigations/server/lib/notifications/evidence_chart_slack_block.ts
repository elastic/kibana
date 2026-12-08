/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS, clampEscapedMrkdwn, clampSlackText } from '@elastic/isomer-sdk/slack';
import type { EvidenceChart } from '@kbn/agentic-investigations-plugin/common';
import { spreadEvenly } from '../../findings_recorder/output_schema';
import type { SlackBlock } from './investigation_slack_composition';

// Slack rejects the whole message when a data visualization block breaks one of these.
// https://docs.slack.dev/reference/block-kit/blocks/data-visualization-block
const MAX_TITLE_LENGTH = 50;
const MAX_AXIS_LABEL_LENGTH = 50;
const MAX_LABEL_LENGTH = 20;
const MAX_POINTS = 20;
const MAX_SERIES = 12;
const MAX_CAPTIONS = 3;
const MAX_CAPTION_LABEL_LENGTH = 100;

/** Lets delivery drop the caption together with its chart. */
export const CHART_CAPTION_BLOCK_ID = 'nightshift-chart-caption';

const Y_UNITS: Record<NonNullable<EvidenceChart['y_axis']['unit']>, string> = {
  number: '',
  percent: '%',
  bytes: 'bytes',
  ms: 'ms',
  s: 's',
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

const yLabel = ({ label, unit }: EvidenceChart['y_axis']): string | undefined => {
  const suffix = unit ? Y_UNITS[unit] : '';
  const text = label && suffix ? `${label} (${suffix})` : label || suffix;
  return text ? clampSlackText(text, MAX_AXIS_LABEL_LENGTH) : undefined;
};

interface Bucket {
  x: string;
  time: number;
  label: string;
}

/** Thins to Slack's point limit over the whole window, keeping the highest bucket so a spike survives. */
const thin = (buckets: Bucket[], series: EvidenceChart['series']): Bucket[] => {
  const picked = spreadEvenly(buckets, MAX_POINTS);
  if (picked.length === buckets.length) {
    return picked;
  }
  // Only a bucket every series has can be drawn, so only one of those can be the peak.
  const height = ({ x }: Bucket): number => {
    const ys = series.map(({ points }) => points.find((point) => point.x === x)?.y);
    return ys.every((y) => y !== undefined) ? Math.max(...(ys as number[])) : -Infinity;
  };
  const peak = buckets.reduce((best, bucket) => (height(bucket) > height(best) ? bucket : best));
  if (picked.some((bucket) => bucket.time === peak.time || height(bucket) >= height(peak))) {
    return picked;
  }
  // The peak sits between two kept buckets: swap in for the nearer one that is not an end.
  const before = picked.filter(({ time }) => time < peak.time).length - 1;
  const swap = [before, before + 1]
    .filter((index) => index > 0 && index < picked.length - 1)
    .reduce((best, index) =>
      Math.abs(picked[index].time - peak.time) < Math.abs(picked[best].time - peak.time)
        ? index
        : best
    );
  return picked.map((bucket, index) => (index === swap ? peak : bucket));
};

const timeLabeler = (times: number[]) => {
  const days = new Set(times.map((time) => new Date(time).toISOString().slice(0, 10)));
  const seconds = times.some((time) => time % 60_000 !== 0);
  return (time: number): string => {
    const iso = new Date(time).toISOString();
    const clock = iso.slice(11, seconds ? 19 : 16);
    return days.size === 1 ? clock : `${iso.slice(5, 10)} ${clock}`;
  };
};

/**
 * An evidence chart as a native Slack `data_visualization` block, or `undefined` when Slack could
 * not draw it as is. The block has no place for annotations, see `evidenceChartCaption`.
 */
export const evidenceChartToSlackBlock = (chart: EvidenceChart): SlackBlock | undefined => {
  const { type, title, x_axis: xAxis, y_axis: yAxis, stacked, series } = chart;
  if ((stacked && type === 'bar') || series.length > MAX_SERIES) {
    return undefined;
  }

  const parsed = [...new Set(series.flatMap(({ points }) => points.map(({ x }) => x)))].map(
    (x) => ({ x, time: xAxis.type === 'time' ? toTime(x) : undefined })
  );
  const temporal = xAxis.type === 'time' && parsed.every(({ time }) => time !== undefined);
  const labeler = temporal ? timeLabeler(parsed.map(({ time }) => time as number)) : undefined;
  const keyed = parsed.map(({ x, time }) => ({
    x,
    time: time ?? 0,
    label: labeler ? labeler(time as number) : x,
  }));
  if (temporal) {
    keyed.sort((a, b) => a.time - b.time);
  }
  const shown = temporal ? thin(keyed, series) : keyed;
  const categories = shown.map(({ label }) => label);

  const names = series.map(({ name }) => clampSlackText(name.trim(), MAX_LABEL_LENGTH));
  if (
    categories.length === 0 ||
    categories.length > MAX_POINTS ||
    new Set(categories).size !== categories.length ||
    categories.some((label) => label.length === 0 || label.length > MAX_LABEL_LENGTH) ||
    new Set(names).size !== names.length ||
    names.some((name) => name.length === 0)
  ) {
    return undefined;
  }

  const plotted = series.map(({ points }, index) => {
    const yByX = new Map(points.map(({ x, y }) => [x, y]));
    return { name: names[index], values: shown.map(({ x }) => yByX.get(x)) };
  });
  if (plotted.some(({ values }) => values.some((value) => value === undefined))) {
    return undefined;
  }

  const xLabel = xAxis.label || (temporal ? 'Time (UTC)' : undefined);
  const yAxisLabel = yLabel(yAxis);
  return {
    type: 'data_visualization',
    title: clampSlackText(title.trim() || 'Evidence', MAX_TITLE_LENGTH),
    chart: {
      type,
      series: plotted.map(({ name, values }) => ({
        name,
        data: categories.map((label, index) => ({ label, value: values[index] as number })),
      })),
      axis_config: {
        categories,
        ...(xLabel ? { x_label: clampSlackText(xLabel, MAX_AXIS_LABEL_LENGTH) } : {}),
        ...(yAxisLabel ? { y_label: yAxisLabel } : {}),
      },
    },
  };
};

/**
 * One Slack mrkdwn line per annotation (a deploy, a time range), for under the chart because the
 * native block cannot mark an x position. `undefined` when the chart has none.
 */
export const evidenceChartCaption = ({
  x_axis: xAxis,
  series,
  annotations = [],
}: EvidenceChart): string | undefined => {
  const marks = annotations
    .map((mark) => ({ ...mark, label: mark.label.replace(/\s+/g, ' ').trim() }))
    .filter(({ label }) => label)
    .slice(0, MAX_CAPTIONS);
  if (marks.length === 0) {
    return undefined;
  }
  const times =
    xAxis.type === 'time'
      ? [
          ...series.flatMap(({ points }) => points.map(({ x }) => x)),
          ...marks.flatMap(({ x, x_end: xEnd }) => (xEnd ? [x, xEnd] : [x])),
        ]
          .map(toTime)
          .filter((time): time is number => time !== undefined)
      : [];
  const labeler = times.length > 0 ? timeLabeler(times) : undefined;
  const when = (x: string, xEnd?: string): string => {
    const from = toTime(x);
    const to = xEnd ? toTime(xEnd) : undefined;
    if (!labeler || from === undefined || (xEnd && to === undefined)) {
      return xEnd ? `${x} to ${xEnd}` : x;
    }
    if (to === undefined) {
      return `${labeler(from)} UTC`;
    }
    return `${labeler(Math.min(from, to))} to ${labeler(Math.max(from, to))} UTC`;
  };

  const lines = marks.map(
    ({ x, x_end: xEnd, label }) =>
      `▲ ${when(x, xEnd)} · ${clampSlackText(label, MAX_CAPTION_LABEL_LENGTH)}`
  );
  return clampEscapedMrkdwn(lines.join('\n'), SLACK_LIMITS.contextElementChars);
};
