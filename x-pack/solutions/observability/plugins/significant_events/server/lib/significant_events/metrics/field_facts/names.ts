/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const ATTRIBUTE_PREFIXES =
  /^(metrics\.|resource\.attributes\.|attributes\.|labels\.|numeric_labels\.)+/;

/** Returns a name stripped of storage prefixes, lower case, with `.` and `_` made equal. */
export const canonicalName = (name: string): string =>
  name
    .replace(ATTRIBUTE_PREFIXES, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_');

/** UCUM units to the Prometheus unit words of the OpenTelemetry to Prometheus name translation. */
const PROMETHEUS_UNIT_WORDS: Readonly<Record<string, string>> = {
  d: 'days',
  h: 'hours',
  min: 'minutes',
  s: 'seconds',
  ms: 'milliseconds',
  us: 'microseconds',
  ns: 'nanoseconds',
  By: 'bytes',
  KiBy: 'kibibytes',
  MiBy: 'mebibytes',
  GiBy: 'gibibytes',
  KBy: 'kilobytes',
  MBy: 'megabytes',
  GBy: 'gigabytes',
  bit: 'bits',
  '%': 'percent',
  Hz: 'hertz',
  Cel: 'celsius',
};

/**
 * Returns the canonical spellings a convention metric name can take once stored, following the
 * OpenTelemetry to Prometheus translation: dots to underscores, a unit word suffix, `_ratio` for
 * unit `1` gauges and `_total` for counters.
 */
export const conventionNameVariants = (
  name: string,
  unit: string,
  metricType: string
): string[] => {
  const base = canonicalName(name);
  const variants = new Set<string>([base]);
  const unitWord = PROMETHEUS_UNIT_WORDS[unit];
  const withUnit =
    unitWord && !base.endsWith(`_${unitWord}`)
      ? `${base}_${unitWord}`
      : unit === '1' && metricType === 'gauge' && !base.endsWith('_ratio')
        ? `${base}_ratio`
        : base;
  variants.add(withUnit);
  if (metricType === 'counter') {
    variants.add(`${base}_total`);
    variants.add(`${withUnit}_total`);
  }
  if (metricType === 'histogram' || metricType === 'summary') {
    // Prometheus exposes histogram parts with these suffixes; stored histograms keep the base.
    for (const suffix of ['_bucket', '_count', '_sum']) variants.add(`${withUnit}${suffix}`);
  }
  return [...variants];
};
