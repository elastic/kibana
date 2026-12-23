/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Turns stats into one `path: value` entry per number, string or null, series buckets included. A
 * comparison of two flattened stats prints only the paths that differ, so a failure names the
 * metric, for example `destinations.es-prod.latency.average.value`, or the bucket, for example
 * `destinations.es-prod.events.incoming.series.points.3.value`.
 */
export const flattenStats = (value: unknown, path = ''): Record<string, unknown> => {
  if (Array.isArray(value)) {
    return Object.assign(
      {},
      ...value.map((entry, index) => flattenStats(entry, `${path}.${index}`))
    );
  }
  if (!isRecord(value)) {
    return { [path]: value };
  }
  return Object.assign(
    {},
    ...Object.entries(value).map(([key, entry]) =>
      flattenStats(entry, path === '' ? key : `${path}.${key}`)
    )
  );
};

/**
 * Moves the start of every series bucket by `shiftMs`. Recorded stats hold the times of the
 * recording, and a replay holds the same metrics shifted in time.
 */
export const shiftSeriesStarts = (value: unknown, shiftMs: number): unknown => {
  if (Array.isArray(value)) {
    return value.map((entry) => shiftSeriesStarts(entry, shiftMs));
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === 'start' && typeof entry === 'string'
        ? new Date(Date.parse(entry) + shiftMs).toISOString()
        : shiftSeriesStarts(entry, shiftMs),
    ])
  );
};

export interface SeriesCheck {
  /** Where the series sits, for example `destinations.es-prod.events.incoming`. */
  path: string;
  total: number;
  /** The sum of the bucket values. */
  sum: number;
  bucketMs: number;
  /** The start of every bucket, in order. */
  starts: number[];
}

/** Finds every series that sits next to a `total`, with what is needed to check it. */
export const collectSeriesChecks = (value: unknown, path = ''): SeriesCheck[] => {
  if (!isRecord(value)) {
    return [];
  }

  const { series, total } = value;
  const own: SeriesCheck[] =
    isRecord(series) &&
    isRecord(total) &&
    typeof total.value === 'number' &&
    typeof series.bucket_ms === 'number' &&
    Array.isArray(series.points)
      ? [
          {
            path,
            total: total.value,
            sum: series.points.reduce((sum, point) => sum + (point?.value ?? 0), 0),
            bucketMs: series.bucket_ms,
            starts: series.points.map((point) => Date.parse(point.start)),
          },
        ]
      : [];

  return [
    ...own,
    ...Object.entries(value).flatMap(([key, entry]) =>
      collectSeriesChecks(entry, path === '' ? key : `${path}.${key}`)
    ),
  ];
};
