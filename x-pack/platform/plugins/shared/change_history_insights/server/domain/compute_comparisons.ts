/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  MetricComparison,
  MetricComparisonDirection,
  MetricComparisonVerdict,
  MetricDefinition,
  MetricValue,
  VersionInsight,
} from '../../common';

interface MetricChange {
  readonly direction: MetricComparisonDirection;
  readonly percentChange: number;
}

/** A relative change from zero is undefined, so any move away from zero counts as ±100%. */
const computeChange = (current: number, baseline: number): MetricChange => {
  if (current === baseline) {
    return { direction: 'flat', percentChange: 0 };
  }
  if (baseline === 0) {
    return current > 0
      ? { direction: 'up', percentChange: 100 }
      : { direction: 'down', percentChange: -100 };
  }
  const rawPercentChange = ((current - baseline) / Math.abs(baseline)) * 100;
  const percentChange = Math.round(rawPercentChange * 10) / 10 || 0;
  const direction = percentChange > 0 ? 'up' : percentChange < 0 ? 'down' : 'flat';
  return { direction, percentChange };
};

const toVerdict = (
  direction: MetricComparisonDirection,
  lowerIsBetter: boolean | undefined
): MetricComparisonVerdict => {
  if (direction === 'flat') {
    return 'no_change';
  }
  if (lowerIsBetter === undefined) {
    return 'changed';
  }
  return (direction === 'down') === lowerIsBetter ? 'improved' : 'regressed';
};

const compareMetric = (
  { computePerDayRate, lowerIsBetter, minSampleCount }: MetricDefinition,
  current: MetricValue | undefined,
  baseline: MetricValue | undefined,
  baselineVersionId: string
): MetricComparison | undefined => {
  if (!current || !baseline || current.value === null || baseline.value === null) {
    return undefined;
  }
  const currentComparable = computePerDayRate ? current.perDay : current.value;
  const baselineComparable = computePerDayRate ? baseline.perDay : baseline.value;
  if (currentComparable === null || baselineComparable === null) {
    return { baselineVersionId, verdict: 'insufficient_data', reason: 'window_too_short' };
  }
  if (minSampleCount !== undefined && current.value + baseline.value < minSampleCount) {
    return { baselineVersionId, verdict: 'insufficient_data', reason: 'low_sample_count' };
  }
  const { direction, percentChange } = computeChange(currentComparable, baselineComparable);
  return {
    baselineVersionId,
    verdict: toVerdict(direction, lowerIsBetter),
    direction,
    percentChange,
  };
};

const compareVersion = (
  version: VersionInsight,
  baseline: VersionInsight,
  definitions: readonly MetricDefinition[]
): VersionInsight => {
  const baselineVersionId = baseline.window.versionId;
  const metrics: Record<string, MetricValue> = { ...version.metrics };
  for (const definition of definitions) {
    const current = version.metrics[definition.id];
    const comparison = compareMetric(
      definition,
      current,
      baseline.metrics[definition.id],
      baselineVersionId
    );
    if (current && comparison) {
      metrics[definition.id] = { ...current, comparison };
    }
  }
  return { ...version, baselineVersionId, metrics };
};

/** Compares every `active` version with the nearest older `active` version. */
export const attachComparisons = (
  newestFirstVersions: readonly VersionInsight[],
  definitions: readonly MetricDefinition[]
): readonly VersionInsight[] => {
  const result = [...newestFirstVersions];
  let baseline: VersionInsight | undefined;
  for (let index = result.length - 1; index >= 0; index--) {
    const version = result[index];
    if (version.window.state !== 'active') {
      continue;
    }
    if (baseline) {
      result[index] = compareVersion(version, baseline, definitions);
    }
    baseline = version;
  }
  return result;
};
