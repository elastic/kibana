/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { EvidenceChart, EvidenceChartAnnotation } from '@kbn/agentic-investigations-impact';
import { SLACK_LIMITS, clampSlackText } from '@elastic/isomer-sdk/slack';
import { oneLine } from '../lib';
import { withNames, withoutName } from './entity_names';
import { hasTimeAxis, toTime } from './evidence_chart_node';

interface EntityChart {
  name: string;
  /** What the chart measures, such as "P95 latency"; empty when it does not say. */
  metric: string;
  chart: EvidenceChart;
}

const toEntityChart = (entityName: string, chart: EvidenceChart): EntityChart => {
  const name = oneLine(entityName);
  return {
    name,
    metric: withoutName(name, chart.title) || oneLine(chart.y_axis.label ?? ''),
    chart,
  };
};

/** A merged chart draws each entity as one series, labeled with its name. */
const canMerge = ({ name, metric, chart }: EntityChart): boolean =>
  metric !== '' &&
  chart.series.length === 1 &&
  name.length <= SLACK_LIMITS.dataVisualizationLabelChars;

const normalized = (value: string = ''): string => oneLine(value).toLowerCase();

/** The x values as the chart draws them: a time axis sorts its points and leaves out unreadable times. */
const drawnXValues = (chart: EvidenceChart): Array<string | number> => {
  const values = chart.series[0].points.map(({ x }) => x);
  return hasTimeAxis(chart)
    ? values.flatMap((value) => toTime(value) ?? []).sort((a, b) => a - b)
    : values;
};

/** Equal for charts that plot the same metric, the same way, over the same x values. */
const signatureOf = ({ name, metric, chart }: EntityChart): string =>
  JSON.stringify([
    normalized(metric),
    normalized(withoutName(name, chart.series[0].name)),
    chart.type,
    chart.x_axis.type,
    normalized(chart.x_axis.label),
    normalized(chart.y_axis.label),
    chart.y_axis.unit,
    drawnXValues(chart),
  ]);

/** Groups the charts to merge. A chart that merges with no other is a group of its own. */
const groupCharts = (charts: readonly EntityChart[]): EntityChart[][] => {
  const groups: EntityChart[][] = [];
  const mergeable = new Map<string, EntityChart[]>();
  for (const entityChart of charts) {
    const signature = canMerge(entityChart) ? signatureOf(entityChart) : undefined;
    const matching = signature === undefined ? undefined : mergeable.get(signature);
    // Series names must be unique, so an entity's second chart of a metric stays apart.
    if (matching && !matching.some(({ name }) => name === entityChart.name)) {
      matching.push(entityChart);
      continue;
    }
    const group = [entityChart];
    groups.push(group);
    if (signature !== undefined && !matching) {
      mergeable.set(signature, group);
    }
  }
  return groups;
};

/** Each distinct annotation once, naming its entities unless every entity has it. */
const mergeAnnotations = (group: readonly EntityChart[]): EvidenceChartAnnotation[] => {
  const distinct = new Map<string, { annotation: EvidenceChartAnnotation; names: Set<string> }>();
  for (const { name, chart } of group) {
    for (const annotation of chart.annotations ?? []) {
      const key = JSON.stringify(annotation);
      const entry = distinct.get(key) ?? { annotation, names: new Set<string>() };
      entry.names.add(name);
      distinct.set(key, entry);
    }
  }
  return [...distinct.values()].map(({ annotation, names }) =>
    names.size === group.length
      ? annotation
      : { ...annotation, label: withNames([...names], annotation.label) }
  );
};

/** One chart titled with the metric, never stacked: that would add up separate entities' values. */
const mergeCharts = (group: readonly EntityChart[]): EvidenceChart => {
  const [{ metric, chart }] = group;
  const annotations = mergeAnnotations(group);
  return {
    type: chart.type,
    title: metric,
    x_axis: chart.x_axis,
    y_axis: chart.y_axis,
    series: group.map(({ name, chart: { series } }) => ({ name, points: series[0].points })),
    ...(annotations.length > 0 && { annotations }),
  };
};

const nameChart = ({ name, chart }: EntityChart): EvidenceChart => ({
  ...chart,
  title: withNames([name], oneLine(chart.title)),
});

/**
 * The affected entities' charts, in order. Entities whose charts plot one metric over the same x
 * values share a chart with a series each; every other chart names its entity in its title.
 */
export const entityCharts = (
  entities: ReadonlyArray<{ name: string; chart?: EvidenceChart }>,
  maxTitleLength: number
): EvidenceChart[] => {
  const charts = entities.flatMap(({ name, chart }) => (chart ? [toEntityChart(name, chart)] : []));
  return groupCharts(charts)
    .flatMap((group) => chunk(group, SLACK_LIMITS.dataVisualizationSeries))
    .map((group) => (group.length > 1 ? mergeCharts(group) : nameChart(group[0])))
    .map((chart) => ({ ...chart, title: clampSlackText(chart.title, maxTitleLength) }));
};
