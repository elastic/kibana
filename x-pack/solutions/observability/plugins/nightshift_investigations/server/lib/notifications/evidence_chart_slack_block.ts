/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { clampSlackText } from '@elastic/isomer-sdk/slack';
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
 * not draw it as is. Annotations are dropped.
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
  // Slack draws at most 20 points: thin a time series over its whole window so the end stays.
  const shown = temporal ? spreadEvenly(keyed, MAX_POINTS) : keyed;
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
