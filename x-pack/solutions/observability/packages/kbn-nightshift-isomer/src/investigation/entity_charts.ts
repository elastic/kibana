/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceChart } from '@kbn/agentic-investigations-impact';
import { SLACK_LIMITS, clampSlackText } from '@elastic/isomer-sdk/slack';
import { oneLine } from '../lib';

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches an entity's whole name, so `db` is not found in "mongodb" or `web` in "web-frontend". */
const wholeName = (name: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRegExp(name)}(?![\\p{L}\\p{N}_-])`, 'giu');

/** Prefixes the names that the text does not already mention. */
const withNames = (names: string[], text: string): string => {
  const missing = names.filter((name) => !wholeName(name).test(text));
  return [missing.join(', '), text].filter(Boolean).join(' · ');
};

/** What a chart measures: its title without the entity's name, or else its y axis label. */
const metricOf = (name: string, { title, y_axis: { label = '' } }: EvidenceChart): string =>
  oneLine(title.replace(wholeName(name), ' ')).replace(/^[\s·:–—-]+|[\s·:–—-]+$/g, '') ||
  oneLine(label);

const normalized = (value: string | undefined): string => oneLine(value ?? '').toLowerCase();

// Charts merge only when they plot one metric over the same x values, so Slack can draw them natively.
const mergeKey = (name: string, chart: EvidenceChart): string | undefined => {
  const [series, ...rest] = chart.series;
  const metric = metricOf(name, chart);
  // Each entity names a series, which Slack draws natively only up to its label limit.
  if (
    !series ||
    rest.length > 0 ||
    !metric ||
    name.length > SLACK_LIMITS.dataVisualizationLabelChars
  ) {
    return undefined;
  }
  return JSON.stringify([
    chart.type,
    chart.x_axis.type,
    normalized(chart.x_axis.label),
    chart.y_axis.unit ?? '',
    normalized(chart.y_axis.label),
    normalized(metric),
    series.points.map(({ x }) => x),
  ]);
};

interface EntityChart {
  name: string;
  chart: EvidenceChart;
}

type Annotation = NonNullable<EvidenceChart['annotations']>[number];

/** Each distinct annotation once, naming its entities unless every member has it. */
const mergedAnnotations = (members: EntityChart[]): Annotation[] => {
  const byKey = new Map<string, { annotation: Annotation; names: Set<string> }>();
  for (const { name, chart } of members) {
    for (const annotation of chart.annotations ?? []) {
      const key = JSON.stringify(annotation);
      const entry = byKey.get(key) ?? { annotation, names: new Set<string>() };
      entry.names.add(name);
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()].map(({ annotation, names }) =>
    names.size === members.length
      ? annotation
      : { ...annotation, label: withNames([...names], annotation.label) }
  );
};

const merged = (members: EntityChart[]): EvidenceChart => {
  const [{ name, chart }] = members;
  // Stacking would add up separate entities' values.
  const { stacked, annotations: _, ...shared } = chart;
  const annotations = mergedAnnotations(members);
  return {
    ...shared,
    title: metricOf(name, chart),
    series: members.map(
      ({
        name: series,
        chart: {
          series: [{ points }],
        },
      }) => ({
        name: series,
        points,
      })
    ),
    ...(annotations.length > 0 && { annotations }),
  };
};

const chunks = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );

/**
 * Affected entities' charts in order, each title naming its entity. Charts of one metric over the
 * same x values merge into one, with a series per entity.
 */
export const entityCharts = (
  entities: ReadonlyArray<{ name: string; chart?: EvidenceChart }>,
  maxTitleLength: number
): EvidenceChart[] => {
  const groups = new Map<string, EntityChart[]>();
  entities.forEach(({ name, chart }, index) => {
    if (chart) {
      const label = oneLine(name);
      const merging = mergeKey(label, chart);
      const key =
        merging && !groups.get(merging)?.some((member) => member.name === label)
          ? merging
          : `unmerged:${index}`;
      groups.set(key, [...(groups.get(key) ?? []), { name: label, chart }]);
    }
  });
  return [...groups.values()].flatMap((members) =>
    chunks(members, SLACK_LIMITS.dataVisualizationSeries).map((chunk) => {
      const [{ name, chart }] = chunk;
      const drawn =
        chunk.length > 1
          ? merged(chunk)
          : { ...chart, title: withNames([name], oneLine(chart.title)) };
      return { ...drawn, title: clampSlackText(drawn.title, maxTitleLength) };
    })
  );
};
